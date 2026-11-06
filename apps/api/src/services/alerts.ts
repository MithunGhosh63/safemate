import type {
  AckType,
  AlertContactState,
  AlertDetail,
  AlertEvent,
  AlertSource,
  AlertStatus,
  AlertSummary,
  LocationInput,
  LocationPoint,
  ResolveReason,
  TripInfo,
  WatchView,
} from "@safemate/shared";
import { LOW_BATTERY_PCT, smsNameFor } from "@safemate/shared";
import type pg from "pg";
import type { Ctx } from "../ctx.ts";
import { tx, type Queryable } from "../db/pool.ts";
import { conflict, notFound } from "../lib/http.ts";
import { listClips } from "./audio.ts";
import { enqueueJob } from "./jobs.ts";
import type { PushMessage } from "./push.ts";
import { publish } from "./realtime.ts";
import { sealEventData } from "../lib/names.ts";
import { listPhotos } from "./photos.ts";
import { missedCheckinAt } from "./checkins.ts";

/** After all contacts have been alerted, keep re-alerting until this many rounds, then stop. */
const MAX_ESCALATION_LEVEL = 6;
/** Contacts can still open the watch link this long after the alert ended (they see "she is safe"). */
const WATCH_GRACE_MS = 24 * 3600 * 1000;

interface AlertRow {
  id: string;
  user_id: string;
  device_id: string | null;
  source: AlertSource;
  status: AlertStatus;
  started_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  resolve_reason: ResolveReason | null;
  ended_by_password: boolean;
  owner_deleted_at: string | null;
  battery_pct: number | null;
  escalation_level: number;
  last_lat: number | null;
  last_lng: number | null;
  last_accuracy: number | null;
  last_located_at: string | null;
  duress_at: string | null;
  hidden_from_owner: boolean;
  battery_warned_at: string | null;
}

interface AlertContactRow {
  id: string;
  alert_id: string;
  contact_id: string | null;
  contact_name: string;
  /** encrypted (see Keys.sealPhone); open with ctx.keys.openPhone */
  contact_phone_enc: Buffer;
  contact_phone_idx: Buffer;
  relation: string;
  priority: number;
  tier: number | null;
  notified_at: string | null;
  sms_requested_at: string | null;
  sms_sent_at: string | null;
  opened_at: string | null;
  ack_type: AckType | null;
  ack_at: string | null;
  owner_sms_at: string | null;
  server_sms_at: string | null;
  helper_lat: number | null;
  helper_lng: number | null;
  helper_accuracy: number | null;
  helper_located_at: string | null;
}

const isTest = (source: AlertSource) => source === "app_test" || source === "device_test";
const isDevice = (source: AlertSource) => source.startsWith("device_");

export function watchUrl(ctx: Ctx, alertContactId: string): string {
  return `${ctx.config.publicUrl}/a/${ctx.keys.signLink("watch", alertContactId)}`;
}

/** The safe trip behind an alert. */
async function tripForAlert(db: Queryable, alertId: string): Promise<TripInfo | null> {
  const r = await db.query<{ data: TripInfo }>(
    "SELECT data FROM alert_events WHERE alert_id = $1 AND type = 'trip' ORDER BY id LIMIT 1",
    [alertId],
  );
  const d = r.rows[0]?.data;
  return d ? { ...d, vehicle: d.vehicle ?? null } : null;
}

async function addEvent(db: Queryable, alertId: string, type: string, data: Record<string, unknown> = {}) {
  await db.query("INSERT INTO alert_events(alert_id, type, data) VALUES ($1, $2, $3)", [alertId, type, sealEventData(data)]);
}

async function lockAlert(c: pg.PoolClient, alertId: string): Promise<AlertRow | null> {
  const r = await c.query<AlertRow>("SELECT * FROM alerts WHERE id = $1 FOR UPDATE", [alertId]);
  return r.rows[0] ?? null;
}

async function insertLocations(c: Queryable, alertId: string, points: LocationInput[], source: "device" | "browser"): Promise<void> {
  if (points.length === 0) return;
  const now = Date.now();
  const rows = points
    .map((p) => {
      let t = p.recordedAt ? Date.parse(p.recordedAt) : now;
      if (!Number.isFinite(t) || t > now + 60_000) t = now; // clock skew: never accept future times
      return { ...p, t };
    })
    .sort((a, b) => a.t - b.t);
  for (const p of rows) {
    await c.query(`INSERT INTO alert_locations(alert_id, lat, lng, accuracy, source, recorded_at) VALUES ($1,$2,$3,$4,$5,$6)`, [
      alertId,
      p.lat,
      p.lng,
      p.accuracy ?? null,
      source,
      new Date(p.t).toISOString(),
    ]);
  }
  const last = rows[rows.length - 1]!;
  await c.query(
    `UPDATE alerts SET last_lat = $2, last_lng = $3, last_accuracy = $4, last_located_at = $5
     WHERE id = $1 AND (last_located_at IS NULL OR last_located_at <= $5)`,
    [alertId, last.lat, last.lng, last.accuracy ?? null, new Date(last.t).toISOString()],
  );
}

/** Marks the next `count` not-yet-notified contacts as notified in round `tier`. */
async function notifyNextTier(c: pg.PoolClient, alert: AlertRow, tier: number, count: number): Promise<AlertContactRow[]> {
  const r = await c.query<AlertContactRow>(
    `UPDATE alert_contacts SET tier = $2, notified_at = now(),
       sms_requested_at = CASE WHEN $4 THEN now() ELSE NULL END
     WHERE id IN (SELECT id FROM alert_contacts WHERE alert_id = $1 AND tier IS NULL ORDER BY priority LIMIT $3)
     RETURNING *`,
    [alert.id, tier, count, isDevice(alert.source)],
  );
  return r.rows.sort((a, b) => a.priority - b.priority);
}

// ---------------------------------------------------------------------------
// Start an alert
// ---------------------------------------------------------------------------

export interface StartAlertInput {
  userId: string;
  source: AlertSource;
  deviceId?: string;
  clientRef?: string;
  location?: LocationInput;
  battery?: number;
  /** the safe trip she did not check in from (shown to her people) */
  trip?: TripInfo;
  /** don't send the first "needs help" messages: the caller warns everyone itself (duress) */
  quiet?: boolean;
}

export interface StartAlertResult {
  alert: AlertSummary;
  created: boolean;
  /** contacts notified in the first round (device sends them SMS) */
  firstTier: { name: string; phone: string; url: string }[];
}

export async function startAlert(ctx: Ctx, input: StartAlertInput): Promise<StartAlertResult> {
  let notified: AlertContactRow[] = [];
  let ownerName = "";
  let lowBattery = false;
  const { alertId, created } = await tx(ctx.db, async (c) => {
    // Idempotency: a device retrying the same request gets the same alert back.
    if (input.deviceId && input.clientRef) {
      const prev = await c.query<{ id: string }>("SELECT id FROM alerts WHERE device_id = $1 AND client_ref = $2", [
        input.deviceId,
        input.clientRef,
      ]);
      if (prev.rows[0]) return { alertId: prev.rows[0].id, created: false };
    }
    // Lock the user row so two simultaneous triggers cannot both create an alert.
    const user = (
      await c.query<{ name: string; initial_notify_count: number; escalate_after_sec: number }>(
        "SELECT name, initial_notify_count, escalate_after_sec FROM users WHERE id = $1 FOR UPDATE",
        [input.userId],
      )
    ).rows[0];
    if (!user) throw notFound("user_not_found");
    ownerName = user.name;

    const open = (
      await c.query<AlertRow>("SELECT * FROM alerts WHERE user_id = $1 AND status <> 'resolved' FOR UPDATE", [input.userId])
    ).rows[0];
    if (open) {
      // Already in an emergency: merge the new trigger into it.
      if (input.location) await insertLocations(c, open.id, [input.location], input.deviceId ? "device" : "browser");
      if (input.battery !== undefined) {
        await c.query("UPDATE alerts SET battery_pct = $2 WHERE id = $1", [open.id, input.battery]);
        lowBattery = await checkBattery(c, open, input.battery);
      }
      // She pressed SOS in the app again after the duress PIN: show the alert on her phone again.
      // A device trigger (motion, button) must not light up her phone: someone may be holding it.
      if (open.hidden_from_owner && input.source === "app_button") {
        await c.query("UPDATE alerts SET hidden_from_owner = false WHERE id = $1", [open.id]);
      }
      await addEvent(c, open.id, "trigger_repeated", { source: input.source });
      if (input.trip) await addEvent(c, open.id, "trip", { ...input.trip });
      await publish(c, { alertId: open.id, userId: input.userId, kind: "trigger_repeated" });
      return { alertId: open.id, created: false };
    }

    const a = (
      await c.query<AlertRow>(
        `INSERT INTO alerts(user_id, device_id, client_ref, source, battery_pct, escalation_level)
         VALUES ($1, $2, $3, $4, $5, 1) RETURNING *`,
        [input.userId, input.deviceId ?? null, input.clientRef ?? null, input.source, input.battery ?? null],
      )
    ).rows[0]!;
    if (input.location) await insertLocations(c, a.id, [input.location], input.deviceId ? "device" : "browser");

    await c.query(
      `INSERT INTO alert_contacts(alert_id, contact_id, contact_name, contact_phone_enc, contact_phone_idx, relation, priority)
       SELECT $1, id, name, phone_enc, phone_idx, relation, priority FROM contacts WHERE user_id = $2`,
      [a.id, input.userId],
    );
    notified = await notifyNextTier(c, a, 1, user.initial_notify_count);

    await addEvent(c, a.id, "alert_started", { source: input.source, battery: input.battery ?? null });
    if (input.trip) await addEvent(c, a.id, "trip", { ...input.trip });
    lowBattery = await checkBattery(c, a, input.battery);
    if (notified.length) {
      await addEvent(c, a.id, "contacts_notified", { tier: 1, names: notified.map((n) => n.contact_name) });
    } else {
      await addEvent(c, a.id, "no_contacts", {});
    }
    if (!isTest(input.source)) {
      await enqueueJob(c, "escalate", { alertId: a.id, expectedLevel: 1 }, new Date(Date.now() + user.escalate_after_sec * 1000));
    }
    await publish(c, { alertId: a.id, userId: input.userId, kind: "started" });
    return { alertId: a.id, created: true };
  });

  if (created && notified.length && !input.quiet) {
    const source = (await getAlertRow(ctx.db, alertId))!.source;
    void sendAlertPushes(ctx, alertId, notified, ownerName, isTest(source) ? "test" : "help");
  }
  if (lowBattery) void sendBatteryPush(ctx, alertId, input.battery!);

  const alert = (await getAlertSummary(ctx.db, alertId))!;
  const tier1 = await ctx.db.query<AlertContactRow>(
    "SELECT * FROM alert_contacts WHERE alert_id = $1 AND tier = 1 ORDER BY priority",
    [alertId],
  );
  return {
    alert,
    created,
    firstTier: tier1.rows.map((r) => ({
      name: r.contact_name,
      phone: ctx.keys.openPhone(r.contact_phone_enc),
      url: watchUrl(ctx, r.id),
    })),
  };
}

async function sendAlertPushes(
  ctx: Ctx,
  alertId: string,
  rows: AlertContactRow[],
  ownerName: string,
  kind: "help" | "test" | "reminder" | "duress",
): Promise<void> {
  const noPush: AlertContactRow[] = [];
  const trip = kind === "help" ? await tripForAlert(ctx.db, alertId) : null;
  const checkin = kind === "help" && !trip && (await getAlertRow(ctx.db, alertId))?.source === "daily_checkin";
  for (const r of rows) {
    if (!r.contact_id) continue;
    const msg: PushMessage = {
      title:
        kind === "help" && trip
          ? `⏰ ${ownerName} didn't check in`
          : checkin
            ? `⏰ ${ownerName} didn't answer her check-in`
            : kind === "test"
              ? `TEST · ${ownerName} is testing SafeMate`
              : kind === "reminder"
                ? `🚨 Still no reply — ${ownerName} needs help`
                : kind === "duress"
                  ? `⚠️ ${ownerName} may be forced to stop her alert`
                  : `🚨 ${ownerName} needs help`,
      body:
        kind === "help" && trip
          ? `She set a safe trip${trip.note ? ` (${trip.note})` : ""}${trip.vehicle ? `, vehicle ${trip.vehicle},` : ""} and didn't say she arrived. Tap to see her last known location. ${ownerName} সময়মতো পৌঁছানোর খবর দেয়নি।`
          : checkin
            ? `She asked SafeMate to check she got home safe, and didn't answer. Please call her. ${ownerName} বাসায় পৌঁছানোর চেক-ইনে উত্তর দেয়নি, তাকে ফোন করুন।`
            : kind === "test"
              ? "This is only a test — tap to see how an alert looks. এটি একটি পরীক্ষা।"
              : kind === "duress"
                ? `She entered her secret code. Her phone shows the alert as ended, but she may still be in danger. Don't call her phone — go to her or call 999. ${ownerName} গোপন কোড দিয়েছে, সে এখনো বিপদে থাকতে পারে।`
                : `Tap to see her live location and tell her you are coming. ${ownerName}-এর সাহায্য দরকার।`,
      url: watchUrl(ctx, r.id),
      tag: `alert-${alertId}`,
      requireInteraction: kind !== "test",
    };
    try {
      const n = await ctx.push.toContact(r.contact_id, msg);
      if (n > 0) await addEvent(ctx.db, alertId, "push_sent", { name: r.contact_name, devices: n });
      else noPush.push(r);
    } catch (err) {
      ctx.log(`push error: ${(err as Error).message}`);
      noPush.push(r);
    }
  }
  await smsFromServer(ctx, alertId, noPush, kind).catch((err) => ctx.log(`sms error: ${(err as Error).message}`));
}

/**
 * Alerts started in the app: people who can't get notifications get an SMS from the server
 * (when a gateway is set up). Once per alert, plus the duress warning. Device alerts are texted
 * by the device itself, and tests never cost an SMS.
 */
async function smsFromServer(
  ctx: Ctx,
  alertId: string,
  rows: AlertContactRow[],
  kind: "help" | "test" | "reminder" | "duress" | "safe" | "check",
): Promise<void> {
  if (!ctx.sms.alertsEnabled || !rows.length || kind === "test" || kind === "reminder") return;
  const a = await getAlertRow(ctx.db, alertId);
  if (!a || isDevice(a.source) || isTest(a.source)) return;
  const u = (
    await ctx.db.query<{ name: string; sms_name: string | null }>("SELECT name, sms_name FROM users WHERE id = $1", [a.user_id])
  ).rows[0]!;
  const who = smsNameFor(u.name, u.sms_name) || u.name;
  const trip = a.source === "trip_timer" ? await tripForAlert(ctx.db, alertId) : null;
  const sent: string[] = [];
  for (const r of rows) {
    if (kind === "help" && r.server_sms_at) continue; // already has the SOS SMS
    if ((kind === "safe" || kind === "check") && !r.server_sms_at) continue; // only people who got an SMS
    const url = watchUrl(ctx, r.id);
    const text =
      kind === "duress"
        ? `SafeMate WARNING: ${who} was forced to cancel her alert, may be in danger. Do NOT call her. Go to her or call 999. Live: ${url}`
        : kind === "safe"
          ? `SafeMate: ${who} is safe now. Thank you for helping.`
          : kind === "check"
            ? `SafeMate: ${who}'s alert was ended with her password, not her PIN. Please call her to check she is OK.`
            : a.source === "trip_timer"
              ? `SafeMate: ${who} did not check in after her trip${trip?.vehicle ? ` (vehicle ${trip.vehicle})` : ""} and may need help. Her last location: ${url}`
              : a.source === "daily_checkin"
                ? `SafeMate: ${who} did not answer her daily "home safe" check-in. Please call her to check she is OK: ${url}`
                : `SafeMate SOS: ${who} needs help. See where she is and tell her you are coming: ${url}`;
    if (await ctx.sms.send(ctx.keys.openPhone(r.contact_phone_enc), text, "alert")) {
      if (kind !== "safe" && kind !== "check") {
        await ctx.db.query(
          "UPDATE alert_contacts SET server_sms_at = now(), notified_at = COALESCE(notified_at, now()) WHERE id = $1",
          [r.id],
        );
      }
      sent.push(r.contact_name);
    }
  }
  if (sent.length && kind !== "safe" && kind !== "check") {
    await addEvent(ctx.db, alertId, "sms_from_server", { names: sent });
    await publish(ctx.db, { alertId, userId: a.user_id, kind: "sms" });
  }
}

/** Marks the alert as battery-warned once; true when contacts should be told now. */
async function checkBattery(c: Queryable, a: AlertRow, battery: number | undefined): Promise<boolean> {
  if (battery === undefined || battery > LOW_BATTERY_PCT || a.battery_warned_at || a.status === "resolved") return false;
  const r = await c.query("UPDATE alerts SET battery_warned_at = now() WHERE id = $1 AND battery_warned_at IS NULL", [a.id]);
  if (!r.rowCount) return false;
  await addEvent(c, a.id, "battery_low", { pct: battery });
  return true;
}

async function sendBatteryPush(ctx: Ctx, alertId: string, pct: number): Promise<void> {
  const r = await ctx.db.query<AlertContactRow & { owner_name: string }>(
    `SELECT ac.*, u.name AS owner_name FROM alert_contacts ac JOIN alerts a ON a.id = ac.alert_id JOIN users u ON u.id = a.user_id
     WHERE ac.alert_id = $1 AND ac.notified_at IS NOT NULL AND (ac.ack_type IS NULL OR ac.ack_type <> 'cant_help')`,
    [alertId],
  );
  for (const row of r.rows) {
    if (!row.contact_id) continue;
    await ctx.push
      .toContact(row.contact_id, {
        title: `🔋 ${row.owner_name}'s battery is at ${pct}%`,
        body: `Her location may stop updating soon. Open the link now to see where she is. ${row.owner_name}-এর ব্যাটারি প্রায় শেষ।`,
        url: watchUrl(ctx, row.id),
        tag: `alert-${alertId}-battery`,
        requireInteraction: true,
      })
      .catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export async function addLocations(
  ctx: Ctx,
  alertId: string,
  points: LocationInput[],
  source: "device" | "browser",
  battery?: number,
): Promise<void> {
  let lowBattery = false;
  await tx(ctx.db, async (c) => {
    const a = await lockAlert(c, alertId);
    if (!a) throw notFound("alert_not_found");
    if (a.status === "resolved") throw conflict("alert_closed");
    await insertLocations(c, alertId, points, source);
    if (battery !== undefined) {
      await c.query("UPDATE alerts SET battery_pct = $2 WHERE id = $1", [alertId, battery]);
      lowBattery = await checkBattery(c, a, battery);
    }
    await publish(c, { alertId, userId: a.user_id, kind: "location" });
  });
  if (lowBattery) await sendBatteryPush(ctx, alertId, battery!);
}

// ---------------------------------------------------------------------------
// Acknowledge ("I'm coming" / "I can't help")
// ---------------------------------------------------------------------------

export async function acknowledge(ctx: Ctx, alertContactId: string, type: AckType, via: "web" | "sms"): Promise<void> {
  let ownerId = "";
  let name = "";
  let alertId = "";
  let hidden = false;
  await tx(ctx.db, async (c) => {
    const ac = (await c.query<AlertContactRow>("SELECT * FROM alert_contacts WHERE id = $1 FOR UPDATE", [alertContactId])).rows[0];
    if (!ac) throw notFound();
    const a = (await lockAlert(c, ac.alert_id))!;
    if (a.status === "resolved") throw conflict("alert_closed");
    ownerId = a.user_id;
    name = ac.contact_name;
    alertId = a.id;
    hidden = a.hidden_from_owner;
    if (ac.ack_type === type) return; // nothing changed

    // Not coming any more: forget where they were.
    await c.query(
      `UPDATE alert_contacts SET ack_type = $2, ack_at = now(), opened_at = COALESCE(opened_at, now()),
         helper_lat = CASE WHEN $2 = 'coming' THEN helper_lat END, helper_lng = CASE WHEN $2 = 'coming' THEN helper_lng END,
         helper_accuracy = CASE WHEN $2 = 'coming' THEN helper_accuracy END, helper_located_at = CASE WHEN $2 = 'coming' THEN helper_located_at END
       WHERE id = $1`,
      [ac.id, type],
    );
    // Someone who replies was obviously reached, even if they were not in the current round.
    if (!ac.notified_at) await c.query("UPDATE alert_contacts SET notified_at = now() WHERE id = $1", [ac.id]);
    await addEvent(c, a.id, "contact_ack", { name: ac.contact_name, type, via });

    if (type === "coming" && a.status === "active") {
      await c.query("UPDATE alerts SET status = 'acknowledged', acknowledged_at = now() WHERE id = $1", [a.id]);
    }
    if (type === "cant_help") {
      const coming = await c.query("SELECT 1 FROM alert_contacts WHERE alert_id = $1 AND ack_type = 'coming'", [a.id]);
      if (coming.rowCount === 0) {
        // If the only person who said "coming" changed their mind, the alert is active again.
        if (a.status === "acknowledged") {
          await c.query("UPDATE alerts SET status = 'active', acknowledged_at = NULL WHERE id = $1", [a.id]);
        }
        if (!isTest(a.source)) {
          await enqueueJob(c, "escalate", { alertId: a.id, expectedLevel: a.escalation_level });
        }
      }
    }
    await publish(c, { alertId: a.id, userId: a.user_id, kind: "ack" });
  });
  // After the duress PIN her phone must stay quiet: someone may be watching it.
  if (type === "coming" && ownerId && !hidden) {
    void ctx.push
      .toUser(ownerId, {
        title: `${name} is coming`,
        body: `${name} আসছে। Help is on the way.`,
        url: `${ctx.config.publicUrl}/`,
        tag: `alert-${alertId}-ack`,
      })
      .catch(() => {});
  }
}

/**
 * A contact who is coming shares where they are, so she can see how far away help is.
 * Only while the alert is open and they still say "I'm coming".
 */
export async function addHelperLocation(ctx: Ctx, alertContactId: string, loc: LocationInput): Promise<void> {
  const at = loc.recordedAt && Date.parse(loc.recordedAt) <= Date.now() + 60_000 ? loc.recordedAt : new Date().toISOString();
  const r = await ctx.db.query<{ alert_id: string; user_id: string }>(
    `UPDATE alert_contacts ac SET helper_lat = $2, helper_lng = $3, helper_accuracy = $4, helper_located_at = $5
     FROM alerts a
     WHERE ac.id = $1 AND a.id = ac.alert_id AND a.status <> 'resolved' AND ac.ack_type = 'coming'
       AND (ac.helper_located_at IS NULL OR ac.helper_located_at <= $5)
     RETURNING ac.alert_id, a.user_id`,
    [alertContactId, loc.lat, loc.lng, loc.accuracy ?? null, at],
  );
  const row = r.rows[0];
  if (row) {
    await publish(ctx.db, { alertId: row.alert_id, userId: row.user_id, kind: "helper" });
    return;
  }
  const s = (
    await ctx.db.query<{ status: string; ack_type: AckType | null }>(
      "SELECT a.status, ac.ack_type FROM alert_contacts ac JOIN alerts a ON a.id = ac.alert_id WHERE ac.id = $1",
      [alertContactId],
    )
  ).rows[0];
  if (!s) throw notFound();
  if (s.status === "resolved") throw conflict("alert_closed");
  if (s.ack_type !== "coming") throw conflict("not_coming");
  // otherwise an older point arrived late: ignore it
}

export async function markOpened(ctx: Ctx, alertContactId: string): Promise<void> {
  const r = await ctx.db.query<{ alert_id: string; contact_name: string }>(
    "UPDATE alert_contacts SET opened_at = now() WHERE id = $1 AND opened_at IS NULL RETURNING alert_id, contact_name",
    [alertContactId],
  );
  const row = r.rows[0];
  if (row) {
    await addEvent(ctx.db, row.alert_id, "contact_opened", { name: row.contact_name });
    const a = await getAlertRow(ctx.db, row.alert_id);
    if (a) await publish(ctx.db, { alertId: a.id, userId: a.user_id, kind: "opened" });
  }
}

// ---------------------------------------------------------------------------
// Escalation (runs as a job)
// ---------------------------------------------------------------------------

export async function escalate(ctx: Ctx, alertId: string, expectedLevel: number): Promise<void> {
  let toPush: AlertContactRow[] = [];
  let reminder = false;
  let ownerName = "";
  await tx(ctx.db, async (c) => {
    const a = await lockAlert(c, alertId);
    if (!a || a.status !== "active" || a.escalation_level !== expectedLevel) return;
    const coming = await c.query("SELECT 1 FROM alert_contacts WHERE alert_id = $1 AND ack_type = 'coming'", [a.id]);
    if ((coming.rowCount ?? 0) > 0) return;

    const user = (
      await c.query<{ name: string; initial_notify_count: number; escalate_after_sec: number }>(
        "SELECT name, initial_notify_count, escalate_after_sec FROM users WHERE id = $1",
        [a.user_id],
      )
    ).rows[0]!;
    ownerName = user.name;
    const level = a.escalation_level + 1;

    const next = await notifyNextTier(c, a, level, user.initial_notify_count);
    if (next.length) {
      toPush = next;
      await addEvent(c, a.id, "contacts_notified", { tier: level, names: next.map((n) => n.contact_name) });
    } else {
      // Everyone has been told. Remind those who have not said they can't help.
      const again = await c.query<AlertContactRow>(
        `SELECT * FROM alert_contacts WHERE alert_id = $1 AND notified_at IS NOT NULL
           AND (ack_type IS NULL OR ack_type <> 'cant_help') ORDER BY priority`,
        [a.id],
      );
      toPush = again.rows;
      reminder = true;
      await addEvent(c, a.id, "contacts_reminded", { round: level, count: again.rows.length });
    }
    await c.query("UPDATE alerts SET escalation_level = $2 WHERE id = $1", [a.id, level]);
    if (level < MAX_ESCALATION_LEVEL) {
      await enqueueJob(c, "escalate", { alertId: a.id, expectedLevel: level }, new Date(Date.now() + user.escalate_after_sec * 1000));
    } else {
      await addEvent(c, a.id, "escalation_finished", {});
    }
    await publish(c, { alertId: a.id, userId: a.user_id, kind: "escalated" });
  });
  if (toPush.length) await sendAlertPushes(ctx, alertId, toPush, ownerName, reminder ? "reminder" : "help");
}

// ---------------------------------------------------------------------------
// Duress PIN: looks like "I'm safe" on her phone, but the alert keeps going
// ---------------------------------------------------------------------------

export async function duressAlert(ctx: Ctx, alertId: string): Promise<void> {
  let rows: AlertContactRow[] = [];
  let ownerName = "";
  await tx(ctx.db, async (c) => {
    const a = await lockAlert(c, alertId);
    if (!a || a.status === "resolved") return;
    await c.query("UPDATE alerts SET duress_at = COALESCE(duress_at, now()), hidden_from_owner = true WHERE id = $1", [a.id]);
    await addEvent(c, a.id, "duress", {});
    const user = (
      await c.query<{ name: string; escalate_after_sec: number }>("SELECT name, escalate_after_sec FROM users WHERE id = $1", [
        a.user_id,
      ])
    ).rows[0]!;
    ownerName = user.name;
    // Everyone hears now: waiting for the next round could cost minutes.
    const level = a.escalation_level + 1;
    const fresh = await notifyNextTier(c, a, level, 100);
    if (fresh.length) {
      await addEvent(c, a.id, "contacts_notified", { tier: level, names: fresh.map((n) => n.contact_name) });
      await c.query("UPDATE alerts SET escalation_level = $2 WHERE id = $1", [a.id, level]);
      if (!isTest(a.source)) {
        await enqueueJob(
          c,
          "escalate",
          { alertId: a.id, expectedLevel: level },
          new Date(Date.now() + user.escalate_after_sec * 1000),
        );
      }
    }
    rows = (
      await c.query<AlertContactRow>(
        `SELECT * FROM alert_contacts WHERE alert_id = $1 AND notified_at IS NOT NULL
           AND (ack_type IS NULL OR ack_type <> 'cant_help') ORDER BY priority`,
        [a.id],
      )
    ).rows;
    await publish(c, { alertId: a.id, userId: a.user_id, kind: "duress" });
  });
  if (rows.length) await sendAlertPushes(ctx, alertId, rows, ownerName, "duress");
}

/** She tapped "SMS" for these people on her alert screen (or offline). */
export async function markOwnerSms(ctx: Ctx, alertId: string, ids: string[]): Promise<void> {
  const r = await ctx.db.query<{ contact_name: string; user_id: string }>(
    `UPDATE alert_contacts ac SET owner_sms_at = now(), notified_at = COALESCE(ac.notified_at, now())
     FROM alerts a
     WHERE a.id = ac.alert_id AND ac.alert_id = $1 AND (ac.id = ANY($2::uuid[]) OR ac.contact_id = ANY($2::uuid[]))
     RETURNING ac.contact_name, a.user_id`,
    [alertId, ids],
  );
  if (!r.rows.length) return;
  await addEvent(ctx.db, alertId, "sms_from_phone", { names: r.rows.map((x) => x.contact_name) });
  await publish(ctx.db, { alertId, userId: r.rows[0]!.user_id, kind: "sms" });
}

// ---------------------------------------------------------------------------
// Resolve ("I'm safe")
// ---------------------------------------------------------------------------

export async function resolveAlert(
  ctx: Ctx,
  alertId: string,
  reason: ResolveReason,
  by: "owner_app" | "device",
  { byPassword = false }: { byPassword?: boolean } = {},
): Promise<void> {
  let notified: AlertContactRow[] = [];
  let ownerName = "";
  await tx(ctx.db, async (c) => {
    const a = await lockAlert(c, alertId);
    if (!a) throw notFound("alert_not_found");
    if (a.status === "resolved") return;
    await c.query(
      `UPDATE alerts SET status = 'resolved', resolved_at = now(), resolve_reason = $2, ended_by_password = $3, hidden_from_owner = false
       WHERE id = $1`,
      [alertId, reason, byPassword],
    );
    // Not in the event: events are shown on her phone, and that must look the same either way.
    await addEvent(c, alertId, "alert_resolved", { reason, by });
    // Helpers' locations are only for while help is on the way.
    await c.query(
      "UPDATE alert_contacts SET helper_lat = NULL, helper_lng = NULL, helper_accuracy = NULL, helper_located_at = NULL WHERE alert_id = $1",
      [alertId],
    );
    // Pending escalation jobs will see status = resolved and do nothing.
    notified = (
      await c.query<AlertContactRow>("SELECT * FROM alert_contacts WHERE alert_id = $1 AND notified_at IS NOT NULL", [alertId])
    ).rows;
    ownerName = (await c.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [a.user_id])).rows[0]!.name;
    await publish(c, { alertId, userId: a.user_id, kind: "resolved" });
  });
  for (const r of notified) {
    if (!r.contact_id) continue;
    void ctx.push
      .toContact(r.contact_id, {
        ...(byPassword
          ? {
              title: `${ownerName}'s alert was ended with her password`,
              body: "Not with her alert PIN. She is probably fine, but please call her to make sure. পিন নয়, পাসওয়ার্ড দিয়ে বন্ধ হয়েছে। একবার ফোন করে খোঁজ নিন।",
            }
          : {
              title: `${ownerName} is safe now`,
              body:
                reason === "false_alarm"
                  ? "ভুল করে অ্যালার্ট গিয়েছিল। It was a false alarm."
                  : `${ownerName} নিরাপদ। She marked herself safe.`,
            }),
        url: watchUrl(ctx, r.id),
        tag: `alert-${alertId}`,
      })
      .catch(() => {});
  }
  void smsFromServer(ctx, alertId, notified, byPassword ? "check" : "safe").catch(() => {});
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function getAlertRow(db: Queryable, alertId: string): Promise<AlertRow | null> {
  return (await db.query<AlertRow>("SELECT * FROM alerts WHERE id = $1", [alertId])).rows[0] ?? null;
}

export function lastLocation(a: AlertRow): LocationPoint | null {
  return a.last_lat !== null && a.last_lng !== null && a.last_located_at
    ? { lat: a.last_lat, lng: a.last_lng, accuracy: a.last_accuracy, recordedAt: a.last_located_at }
    : null;
}

/** After the duress PIN, her own screens must show the alert as ended at that moment. */
const isMasked = (a: AlertRow) => a.hidden_from_owner && a.duress_at !== null;

async function toSummary(db: Queryable, a: AlertRow, forOwner = false): Promise<AlertSummary> {
  let deviceName: string | null = null;
  if (a.device_id) {
    deviceName = (await db.query<{ name: string }>("SELECT name FROM devices WHERE id = $1", [a.device_id])).rows[0]?.name ?? null;
  }
  const base: AlertSummary = {
    id: a.id,
    status: a.status,
    source: a.source,
    startedAt: a.started_at,
    acknowledgedAt: a.acknowledged_at,
    resolvedAt: a.resolved_at,
    resolveReason: a.resolve_reason,
    deviceName,
    batteryPct: a.battery_pct,
    lastLocation: lastLocation(a),
    escalationLevel: a.escalation_level,
  };
  if (!forOwner || !isMasked(a)) return base;
  const before = await getLocations(db, a.id, 1, true);
  const ack = await db.query<{ early: boolean }>(
    "SELECT acknowledged_at < duress_at AS early FROM alerts WHERE id = $1 AND acknowledged_at IS NOT NULL",
    [a.id],
  );
  return {
    ...base,
    status: "resolved",
    resolvedAt: a.duress_at,
    resolveReason: "safe",
    acknowledgedAt: ack.rows[0]?.early ? a.acknowledged_at : null,
    lastLocation: before[before.length - 1] ?? null,
  };
}

export async function getAlertSummary(db: Queryable, alertId: string): Promise<AlertSummary | null> {
  const a = await getAlertRow(db, alertId);
  return a ? toSummary(db, a) : null;
}

/** Location trail, oldest first. `beforeDuress` keeps only points from before the duress PIN. */
async function getLocations(db: Queryable, alertId: string, limit = 500, beforeDuress = false): Promise<LocationPoint[]> {
  const r = await db.query<{ lat: number; lng: number; accuracy: number | null; recorded_at: string }>(
    `SELECT lat, lng, accuracy, recorded_at FROM (
       SELECT l.* FROM alert_locations l JOIN alerts a ON a.id = l.alert_id
       WHERE l.alert_id = $1 AND (NOT $3 OR a.duress_at IS NULL OR l.received_at < a.duress_at)
       ORDER BY l.recorded_at DESC LIMIT $2
     ) t ORDER BY recorded_at`,
    [alertId, limit, beforeDuress],
  );
  return r.rows.map((p) => ({ lat: p.lat, lng: p.lng, accuracy: p.accuracy, recordedAt: p.recorded_at }));
}

/** Her view of one alert. While a duress alert is hidden, everything after the PIN is left out. */
export async function getAlertDetail(ctx: Ctx, alertId: string, userId: string): Promise<AlertDetail | null> {
  const db = ctx.db;
  const a = await getAlertRow(db, alertId);
  if (!a || a.user_id !== userId || a.owner_deleted_at) return null;
  const masked = isMasked(a);
  // "cut": the moment of the duress PIN when masking, otherwise no limit.
  const contacts = await db.query<AlertContactRow & { push_enabled: boolean }>(
    `WITH cut AS (SELECT CASE WHEN $2 THEN duress_at END AS t FROM alerts WHERE id = $1)
     SELECT ac.id, ac.alert_id, ac.contact_id, ac.contact_name, ac.contact_phone_enc, ac.relation, ac.priority, ac.tier,
       CASE WHEN cut.t IS NULL OR ac.notified_at < cut.t THEN ac.notified_at END AS notified_at,
       CASE WHEN cut.t IS NULL OR ac.opened_at < cut.t THEN ac.opened_at END AS opened_at,
       CASE WHEN cut.t IS NULL OR ac.ack_at < cut.t THEN ac.ack_type END AS ack_type,
       CASE WHEN cut.t IS NULL OR ac.ack_at < cut.t THEN ac.ack_at END AS ack_at,
       CASE WHEN cut.t IS NULL OR ac.sms_sent_at < cut.t THEN ac.sms_sent_at END AS sms_sent_at,
       CASE WHEN cut.t IS NULL OR ac.owner_sms_at < cut.t THEN ac.owner_sms_at END AS owner_sms_at,
       CASE WHEN cut.t IS NULL OR ac.server_sms_at < cut.t THEN ac.server_sms_at END AS server_sms_at,
       ac.sms_requested_at, ac.helper_lat, ac.helper_lng, ac.helper_accuracy, ac.helper_located_at,
       EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.contact_id = ac.contact_id) AS push_enabled
     FROM alert_contacts ac, cut WHERE ac.alert_id = $1 ORDER BY ac.priority`,
    [alertId, masked],
  );
  const events = await db.query<{ id: number; type: string; at: string; data: Record<string, unknown> }>(
    `SELECT e.id, e.type, e.at, e.data FROM alert_events e JOIN alerts a ON a.id = e.alert_id
     WHERE e.alert_id = $1 AND (NOT $2 OR e.at < a.duress_at) ORDER BY e.id`,
    [alertId, masked],
  );
  const eventList = events.rows as AlertEvent[];
  if (masked) eventList.push({ id: -1, type: "alert_resolved", at: a.duress_at!, data: { reason: "safe", by: "owner_app" } });
  const open = a.status !== "resolved" && !masked;
  return {
    ...(await toSummary(db, a, true)),
    audio: await listClips(db, alertId, masked ? a.duress_at : null),
    photos: await listPhotos(db, alertId, masked ? a.duress_at : null),
    locations: await getLocations(db, alertId, 500, masked),
    contacts: contacts.rows.map((r): AlertContactState => ({
      contactId: r.contact_id ?? r.id,
      name: r.contact_name,
      phone: ctx.keys.openPhone(r.contact_phone_enc),
      relation: r.relation,
      notifiedAt: r.notified_at,
      openedAt: r.opened_at,
      ackType: r.ack_type,
      ackAt: r.ack_at,
      smsAt: r.sms_sent_at ?? r.server_sms_at ?? r.owner_sms_at,
      smsBy: r.sms_sent_at ? "device" : r.server_sms_at ? "server" : r.owner_sms_at ? "phone" : null,
      pushEnabled: r.push_enabled,
      watchUrl: open && r.notified_at ? watchUrl(ctx, r.id) : null,
      helperLocation:
        open && r.ack_type === "coming" && r.helper_lat !== null && r.helper_lng !== null && r.helper_located_at
          ? { lat: r.helper_lat, lng: r.helper_lng, accuracy: r.helper_accuracy, recordedAt: r.helper_located_at }
          : null,
    })),
    events: eventList,
  };
}

export async function listAlerts(db: Queryable, userId: string, limit = 30): Promise<AlertSummary[]> {
  const r = await db.query<AlertRow>(
    "SELECT * FROM alerts WHERE user_id = $1 AND owner_deleted_at IS NULL ORDER BY started_at DESC LIMIT $2",
    [userId, limit],
  );
  return Promise.all(r.rows.map((a) => toSummary(db, a, true)));
}

/**
 * She deletes an alert from her history. A finished alert is deleted for real (its trail, sound
 * and timeline go with it). A silent alert that is still running, or a delete confirmed with the
 * duress PIN, is only hidden from her: to her phone it looks the same, and the help goes on.
 */
export async function deleteAlertForOwner(ctx: Ctx, userId: string, alertId: string, how: "real" | "hide"): Promise<void> {
  const a = await getAlertRow(ctx.db, alertId);
  if (!a || a.user_id !== userId || a.owner_deleted_at) throw notFound();
  const open = a.status !== "resolved";
  if (open && !a.hidden_from_owner) throw conflict("alert_open"); // end it first
  if (how === "hide" || open) {
    await ctx.db.query("UPDATE alerts SET owner_deleted_at = now() WHERE id = $1", [alertId]);
    return;
  }
  await ctx.db.query("DELETE FROM alerts WHERE id = $1", [alertId]);
}

/** The open alert, including one running silently after the duress PIN (devices, server logic). */
export async function getOpenAlertId(db: Queryable, userId: string): Promise<string | null> {
  const r = await db.query<{ id: string }>("SELECT id FROM alerts WHERE user_id = $1 AND status <> 'resolved'", [userId]);
  return r.rows[0]?.id ?? null;
}

/** The open alert as her app may show it: a silent duress alert is not shown. */
export async function getVisibleOpenAlertId(db: Queryable, userId: string): Promise<string | null> {
  const r = await db.query<{ id: string }>(
    "SELECT id FROM alerts WHERE user_id = $1 AND status <> 'resolved' AND NOT hidden_from_owner",
    [userId],
  );
  return r.rows[0]?.id ?? null;
}

/** A silent (duress) alert that is still running, if any. */
export async function getSilentAlertId(db: Queryable, userId: string): Promise<string | null> {
  const r = await db.query<{ id: string }>("SELECT id FROM alerts WHERE user_id = $1 AND status <> 'resolved' AND hidden_from_owner", [
    userId,
  ]);
  return r.rows[0]?.id ?? null;
}

/** Look up an alert_contacts row from a watch-link token. */
export async function resolveWatchToken(
  ctx: Ctx,
  token: string,
): Promise<{ alertContactId: string; alertId: string; userId: string } | null> {
  const id = ctx.keys.verifyLink("watch", token);
  if (!id) return null;
  const r = await ctx.db.query<{ alert_id: string; user_id: string; status: AlertStatus; resolved_at: string | null }>(
    `SELECT ac.alert_id, a.user_id, a.status, a.resolved_at
     FROM alert_contacts ac JOIN alerts a ON a.id = ac.alert_id WHERE ac.id = $1`,
    [id],
  );
  const row = r.rows[0];
  if (!row) return null;
  if (row.status === "resolved" && row.resolved_at && Date.now() - Date.parse(row.resolved_at) > WATCH_GRACE_MS) {
    return null; // link expired
  }
  return { alertContactId: id, alertId: row.alert_id, userId: row.user_id };
}

export async function getWatchView(ctx: Ctx, alertContactId: string): Promise<WatchView | null> {
  const db = ctx.db;
  const r = await db.query<AlertContactRow & { owner_name: string; owner_phone_enc: Buffer }>(
    `SELECT ac.*, u.name AS owner_name, u.phone_enc AS owner_phone_enc
     FROM alert_contacts ac JOIN alerts a ON a.id = ac.alert_id JOIN users u ON u.id = a.user_id
     WHERE ac.id = $1`,
    [alertContactId],
  );
  const me = r.rows[0];
  if (!me) return null;
  const a = (await getAlertRow(db, me.alert_id))!;
  const open = a.status !== "resolved";
  const helpers = await db.query<{ contact_name: string; ack_type: AckType; ack_at: string }>(
    `SELECT contact_name, ack_type, ack_at FROM alert_contacts
     WHERE alert_id = $1 AND ack_type IS NOT NULL AND id <> $2 ORDER BY ack_at`,
    [a.id, me.id],
  );
  return {
    alertId: a.id,
    ownerName: me.owner_name,
    ownerPhone: ctx.keys.openPhone(me.owner_phone_enc),
    contactName: me.contact_name,
    status: a.status,
    isTest: isTest(a.source),
    startedAt: a.started_at,
    resolvedAt: a.resolved_at,
    resolveReason: a.resolve_reason,
    batteryPct: open ? a.battery_pct : null,
    // Privacy: location is only visible while the alert is open.
    locations: open ? await getLocations(db, a.id) : [],
    lastLocation: open ? lastLocation(a) : null,
    myAck: me.ack_type,
    helpers: helpers.rows.map((h) => ({ name: h.contact_name, ackType: h.ack_type, at: h.ack_at })),
    duress: open && a.duress_at !== null,
    endedByPassword: !open && a.ended_by_password,
    trip: a.source === "trip_timer" ? await tripForAlert(db, a.id) : null,
    checkinMissedAt: a.source === "daily_checkin" ? await missedCheckinAt(db, a.id) : null,
    audio: open ? await listClips(db, a.id) : [],
    photos: open ? await listPhotos(db, a.id) : [],
  };
}

/** What the device needs when it polls during an alert. */
export async function getDeviceAlertStatus(ctx: Ctx, alertId: string, deviceUserId: string) {
  const a = await getAlertRow(ctx.db, alertId);
  if (!a || a.user_id !== deviceUserId) return null;
  const rows = (
    await ctx.db.query<AlertContactRow & { duress_sms_due: boolean }>(
      `SELECT ac.*, (a.duress_at IS NOT NULL AND ac.notified_at IS NOT NULL
                     AND (ac.ack_type IS NULL OR ac.ack_type <> 'cant_help')
                     AND (ac.sms_sent_at IS NULL OR ac.sms_sent_at < a.duress_at)) AS duress_sms_due
       FROM alert_contacts ac JOIN alerts a ON a.id = ac.alert_id
       WHERE ac.alert_id = $1 ORDER BY ac.priority`,
      [alertId],
    )
  ).rows;
  const coming = rows.filter((r) => r.ack_type === "coming").sort((x, y) => (x.ack_at! < y.ack_at! ? -1 : 1));
  const open = a.status !== "resolved";
  const duress = open && a.duress_at !== null;
  return {
    alertId: a.id,
    status: a.status,
    escalationLevel: a.escalation_level,
    /** true once at least one contact said they are coming -> vibrate "help is coming" (not in silent mode) */
    helpComing: coming.length > 0,
    comingNames: coming.map((r) => r.contact_name),
    /**
     * She cancelled under pressure (secret pattern on the device, or the duress PIN in the app).
     * The device must look cancelled (no vibration, no light) but keep sending location quietly,
     * and send the duress SMS text to `smsTargets`.
     */
    duress,
    /** contacts the server wants the device to SMS now (not confirmed sent yet) */
    smsTargets: !open
      ? []
      : rows
          .filter((r) => (duress ? r.duress_sms_due : r.sms_requested_at && !r.sms_sent_at && !r.ack_type))
          .map((r) => ({ name: r.contact_name, phone: ctx.keys.openPhone(r.contact_phone_enc), url: watchUrl(ctx, r.id) })),
  };
}

export async function markSmsSent(ctx: Ctx, alertId: string, phones: string[]): Promise<void> {
  if (!phones.length) return;
  // After a duress cancel the same people get a second SMS (the warning), so "sent" moves forward.
  const r = await ctx.db.query<{ contact_name: string }>(
    `UPDATE alert_contacts ac SET sms_sent_at = now(), notified_at = COALESCE(ac.notified_at, now())
     FROM alerts a
     WHERE a.id = ac.alert_id AND ac.alert_id = $1 AND ac.contact_phone_idx = ANY($2::bytea[])
       AND (ac.sms_sent_at IS NULL OR (a.duress_at IS NOT NULL AND ac.sms_sent_at < a.duress_at))
     RETURNING ac.contact_name`,
    [alertId, phones.map((p) => ctx.keys.phoneIdx(p))],
  );
  if (r.rows.length) await addEvent(ctx.db, alertId, "sms_sent", { names: r.rows.map((x) => x.contact_name) });
  const a = await getAlertRow(ctx.db, alertId);
  if (a) await publish(ctx.db, { alertId, userId: a.user_id, kind: "sms" });
}

export async function findAlertContactByPhone(ctx: Ctx, alertId: string, phone: string): Promise<string | null> {
  const r = await ctx.db.query<{ id: string }>("SELECT id FROM alert_contacts WHERE alert_id = $1 AND contact_phone_idx = $2", [
    alertId,
    ctx.keys.phoneIdx(phone),
  ]);
  return r.rows[0]?.id ?? null;
}

/** Data minimisation: precise location trails are deleted 30 days after an alert ends. */
export async function purgeOldLocations(db: Queryable, days = 30): Promise<number> {
  const r = await db.query(
    `WITH old AS (SELECT id FROM alerts WHERE status = 'resolved' AND resolved_at < now() - ($1 || ' days')::interval
                    AND (last_lat IS NOT NULL OR EXISTS (SELECT 1 FROM alert_locations l WHERE l.alert_id = alerts.id)))
     , del AS (DELETE FROM alert_locations WHERE alert_id IN (SELECT id FROM old))
     UPDATE alerts SET last_lat = NULL, last_lng = NULL, last_accuracy = NULL WHERE id IN (SELECT id FROM old)`,
    [String(days)],
  );
  return r.rowCount ?? 0;
}
