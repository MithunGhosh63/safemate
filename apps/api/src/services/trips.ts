import type { LocationInput, Trip, TripFollower, TripFollowStatus, TripFollowView, TripInfo, TripKind } from "@safemate/shared";
import { TRIP_GRACE_SEC, TRIP_MAX_HOURS, smsNameFor } from "@safemate/shared";
import type { FastifyRequest } from "fastify";
import type { Ctx } from "../ctx.ts";
import { tx, type Queryable } from "../db/pool.ts";
import { badRequest, conflict, notFound } from "../lib/http.ts";
import { duressAlert, startAlert, watchUrl } from "./alerts.ts";
import { enqueueJob } from "./jobs.ts";
import { checkAlertPin } from "./pin.ts";
import { sealName } from "../lib/names.ts";
import { randomUUID } from "node:crypto";
import { PHOTO_MAX_BYTES, photoAad, plateAad } from "./photos.ts";

/**
 * Safe trip ("check-in timer"). She says how long she needs. At that time her phone gets a
 * reminder; if she still has not checked in `grace_sec` later, the server starts an alert with
 * the last place her phone reported. It works even if her phone is off, lost or taken, because
 * the timer runs on the server.
 */

interface TripRow {
  id: string;
  kind: TripKind;
  user_id: string;
  note: string | null;
  vehicle: string | null;
  vehicle_photo: Buffer | null;
  vehicle_photo_mime: string | null;
  started_at: string;
  due_at: string;
  grace_sec: number;
  extend_count: number;
  reminded_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  alert_id: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_accuracy: number | null;
  last_located_at: string | null;
}

const iso = (t: string | Date) => new Date(t).toISOString();

function toTrip(r: TripRow, followers: TripFollower[] = []): Trip {
  return {
    followers,
    id: r.id,
    kind: r.kind,
    note: r.note,
    vehicle: r.vehicle,
    vehiclePhoto: !!r.vehicle_photo,
    startedAt: iso(r.started_at),
    dueAt: iso(r.due_at),
    graceSec: r.grace_sec,
    extendCount: r.extend_count,
    lastLocation:
      r.last_lat !== null && r.last_lng !== null && r.last_located_at
        ? { lat: r.last_lat, lng: r.last_lng, accuracy: r.last_accuracy, recordedAt: iso(r.last_located_at) }
        : null,
  };
}

/** The jobs carry the due time they were made for; after an extension they do nothing. */
async function scheduleJobs(db: Queryable, t: TripRow): Promise<void> {
  const due = new Date(t.due_at);
  const payload = { tripId: t.id, dueAt: iso(t.due_at) };
  // Sharing her location just ends at its time: no reminder, no alert.
  if (t.kind === "share") return void (await enqueueJob(db, "share_end", payload, due));
  await enqueueJob(db, "trip_due", payload, due);
  await enqueueJob(db, "trip_overdue", payload, new Date(due.getTime() + t.grace_sec * 1000));
}

export async function getOpenTrip(ctx: Ctx, userId: string): Promise<Trip | null> {
  const r = await ctx.db.query<TripRow>("SELECT * FROM trips WHERE user_id = $1 AND ended_at IS NULL", [userId]);
  return r.rows[0] ? toTrip(r.rows[0], await followersOf(ctx, ctx.db, r.rows[0].id)) : null;
}

// ---------------------------------------------------------------------------
// Followers: people she lets watch the trip live
// ---------------------------------------------------------------------------

/** A follow link stays open this long after the trip ends, to show "arrived safely". */
const FOLLOW_GRACE_MS = 6 * 3600_000;

interface FollowerRow {
  id: string;
  trip_id: string;
  contact_id: string | null;
  contact_name: string;
  pushed_at: string | null;
  sms_at: string | null;
  opened_at: string | null;
}

export const followUrl = (ctx: Ctx, followerId: string) => `${ctx.config.publicUrl}/f/${ctx.keys.signLink("follow", followerId)}`;

async function followersOf(ctx: Ctx, db: Queryable, tripId: string): Promise<TripFollower[]> {
  // Names are sealed in the database, so they are sorted here, after opening.
  const r = await db.query<FollowerRow>("SELECT * FROM trip_followers WHERE trip_id = $1", [tripId]);
  r.rows.sort((a, b) => a.contact_name.localeCompare(b.contact_name));
  return r.rows.map((f) => ({
    contactId: f.contact_id ?? f.id,
    name: f.contact_name,
    url: followUrl(ctx, f.id),
    told: !!(f.pushed_at || f.sms_at),
    openedAt: f.opened_at ? iso(f.opened_at) : null,
  }));
}

const dhakaTime = (t: string | Date) =>
  new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" }).format(new Date(t));

/**
 * Tell followers: the trip started (notification, or an SMS when the server can send one),
 * she arrived, or she ended it. The end messages go only by the channel that reached them.
 */
async function tellFollowers(ctx: Ctx, tripId: string, kind: "start" | "arrived" | "cancelled"): Promise<void> {
  const t = (
    await ctx.db.query<TripRow & { owner_name: string; sms_name: string | null }>(
      "SELECT t.*, u.name AS owner_name, u.sms_name FROM trips t JOIN users u ON u.id = t.user_id WHERE t.id = $1",
      [tripId],
    )
  ).rows[0];
  if (!t) return;
  // Sharing her location: they are told when it starts; the end shows on their page (no extra noise).
  if (t.kind === "share" && kind !== "start") return;
  const share = t.kind === "share";
  const rows = (await ctx.db.query<FollowerRow>("SELECT * FROM trip_followers WHERE trip_id = $1", [tripId])).rows;
  const who = t.owner_name;
  const whoSms = smsNameFor(t.owner_name, t.sms_name) || t.owner_name;
  for (const f of rows) {
    if (!f.contact_id) continue;
    const url = followUrl(ctx, f.id);
    if (kind === "start" || f.pushed_at) {
      const n = await ctx.push
        .toContact(f.contact_id, {
          title: share
            ? `📍 ${who} is sharing her location`
            : kind === "start"
              ? `🧭 ${who} is on her way`
              : kind === "arrived"
                ? `✅ ${who} arrived safely`
                : `${who} ended her trip`,
          body: share
            ? `Until ${dhakaTime(t.due_at)}. Tap to see where she is. ${who} তার লোকেশন শেয়ার করছে।`
            : kind === "start"
              ? `${t.note ? `${t.note}. ` : ""}${t.vehicle ? `Vehicle: ${t.vehicle}. ` : ""}She should arrive by ${dhakaTime(t.due_at)}. Tap to follow her on the map. ${who} রওনা দিয়েছে।`
              : kind === "arrived"
                ? `She tapped "I'm here". ${who} নিরাপদে পৌঁছেছে।`
                : "She ended her safe trip.",
          url,
          tag: `trip-${t.id}`,
          requireInteraction: false,
        })
        .catch(() => 0);
      if (n > 0 && kind === "start") await ctx.db.query("UPDATE trip_followers SET pushed_at = now() WHERE id = $1", [f.id]);
      if (n > 0) continue;
    }
    if (!ctx.sms.enabled || (kind !== "start" && !f.sms_at)) continue;
    const phone = (await ctx.db.query<{ phone_enc: Buffer }>("SELECT phone_enc FROM contacts WHERE id = $1", [f.contact_id])).rows[0];
    if (!phone) continue;
    const text = share
      ? `SafeMate: ${whoSms} is sharing her location with you until ${dhakaTime(t.due_at)}. See it: ${url}`
      : kind === "start"
        ? `SafeMate: ${whoSms} is on her way${t.note ? ` (${t.note})` : ""}${t.vehicle ? `, vehicle ${t.vehicle}` : ""}, due by ${dhakaTime(t.due_at)}. Follow her: ${url}`
        : kind === "arrived"
          ? `SafeMate: ${whoSms} arrived safely.`
          : `SafeMate: ${whoSms} ended her trip.`;
    if ((await ctx.sms.send(ctx.keys.openPhone(phone.phone_enc), text, "trip")) && kind === "start") {
      await ctx.db.query("UPDATE trip_followers SET sms_at = now() WHERE id = $1", [f.id]);
    }
  }
}

/** What a follower sees. Null when the link is wrong or has expired. */
export async function getFollowView(ctx: Ctx, token: string): Promise<TripFollowView | null> {
  const id = ctx.keys.verifyLink("follow", token);
  if (!id) return null;
  const r = await ctx.db.query<
    FollowerRow & TripRow & { follower_id: string; owner_name: string; owner_phone_enc: Buffer; alert_contact_id: string | null }
  >(
    `SELECT f.id AS follower_id, f.contact_id, f.contact_name, t.*, u.name AS owner_name, u.phone_enc AS owner_phone_enc,
       (SELECT ac.id FROM alert_contacts ac WHERE ac.alert_id = t.alert_id AND ac.contact_id = f.contact_id) AS alert_contact_id
     FROM trip_followers f JOIN trips t ON t.id = f.trip_id JOIN users u ON u.id = t.user_id WHERE f.id = $1`,
    [id],
  );
  const v = r.rows[0];
  if (!v) return null;
  if (v.ended_at && Date.now() - new Date(v.ended_at).getTime() > FOLLOW_GRACE_MS) return null;
  await ctx.db.query("UPDATE trip_followers SET opened_at = COALESCE(opened_at, now()) WHERE id = $1", [v.follower_id]);
  const status: TripFollowStatus = v.alert_id
    ? "alerted"
    : v.ended_at
      ? (v.end_reason as "arrived" | "cancelled" | "expired")
      : v.kind === "trip" && Date.now() >= new Date(v.due_at).getTime()
        ? "overdue"
        : "on_the_way";
  const open = !v.ended_at;
  return {
    kind: v.kind,
    ownerName: v.owner_name,
    ownerPhone: ctx.keys.openPhone(v.owner_phone_enc),
    contactName: v.contact_name,
    note: open ? v.note : null,
    vehicle: open ? v.vehicle : null,
    vehiclePhoto: open && !!v.vehicle_photo,
    startedAt: iso(v.started_at),
    dueAt: iso(v.due_at),
    status,
    endedAt: v.ended_at ? iso(v.ended_at) : null,
    lastLocation: open ? toTrip(v).lastLocation : null,
    alertUrl: v.alert_id && v.alert_contact_id ? watchUrl(ctx, v.alert_contact_id) : null,
  };
}

export async function startTrip(
  ctx: Ctx,
  userId: string,
  input: { minutes: number; note?: string; vehicle?: string; location?: LocationInput; followers?: string[]; kind?: TripKind },
): Promise<Trip> {
  const kind = input.kind ?? "trip";
  const trip = await tx(ctx.db, async (c) => {
    await c.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const open = await c.query("SELECT 1 FROM trips WHERE user_id = $1 AND ended_at IS NULL", [userId]);
    if (open.rowCount) throw conflict("trip_active");
    const loc = input.location;
    const t = (
      await c.query<TripRow>(
        `INSERT INTO trips(user_id, note, due_at, grace_sec, last_lat, last_lng, last_accuracy, last_located_at, vehicle, kind)
         VALUES ($1, $2, now() + make_interval(mins => $3::int), $4::int, $5, $6, $7, CASE WHEN $5::float8 IS NULL THEN NULL ELSE now() END, $8, $9)
         RETURNING *`,
        [
          userId,
          sealName(input.note || null),
          input.minutes,
          kind === "share" ? 0 : TRIP_GRACE_SEC,
          loc?.lat ?? null,
          loc?.lng ?? null,
          loc?.accuracy ?? null,
          sealName(input.vehicle || null),
          kind,
        ],
      )
    ).rows[0]!;
    await scheduleJobs(c, t);
    if (input.followers?.length) {
      const own = await c.query(
        `INSERT INTO trip_followers(trip_id, contact_id, contact_name)
         SELECT $1, id, name FROM contacts WHERE user_id = $2 AND id = ANY($3::uuid[]) RETURNING id`,
        [t.id, userId, input.followers],
      );
      if (own.rowCount !== new Set(input.followers).size) throw badRequest("unknown_contact");
    }
    return t;
  });
  if (input.followers?.length)
    await tellFollowers(ctx, trip.id, "start").catch((err) => ctx.log(`trip followers: ${(err as Error).message}`));
  return toTrip(trip, await followersOf(ctx, ctx.db, trip.id));
}

async function lockOwnTrip(c: Queryable, tripId: string, userId: string): Promise<TripRow> {
  const t = (await c.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId])).rows[0];
  if (!t || t.user_id !== userId) throw notFound("trip_not_found");
  if (t.ended_at) throw conflict("trip_ended");
  return t;
}

/** "I need more time": the new time counts from now, or from the old time if that is still ahead. */
export async function extendTrip(ctx: Ctx, userId: string, tripId: string, minutes: number): Promise<Trip> {
  return tx(ctx.db, async (c) => {
    const old = await lockOwnTrip(c, tripId, userId);
    const t = (
      await c.query<TripRow>(
        `UPDATE trips SET due_at = GREATEST(due_at, now()) + make_interval(mins => $2::int),
           extend_count = extend_count + 1, reminded_at = NULL
         WHERE id = $1 RETURNING *`,
        [old.id, minutes],
      )
    ).rows[0]!;
    if (new Date(t.due_at).getTime() - new Date(t.started_at).getTime() > TRIP_MAX_HOURS * 3600_000) {
      throw badRequest("trip_too_long"); // rolls the update back
    }
    await scheduleJobs(c, t);
    return toTrip(t, await followersOf(ctx, c, t.id));
  });
}

/** Her phone reports where she is while the trip screen is open. */
export async function addTripLocation(ctx: Ctx, userId: string, tripId: string, loc: LocationInput): Promise<void> {
  const at = loc.recordedAt && Date.parse(loc.recordedAt) <= Date.now() + 60_000 ? loc.recordedAt : iso(new Date());
  const r = await ctx.db.query(
    `UPDATE trips SET last_lat = $3, last_lng = $4, last_accuracy = $5, last_located_at = $6
     WHERE id = $1 AND user_id = $2 AND ended_at IS NULL AND (last_located_at IS NULL OR last_located_at <= $6)`,
    [tripId, userId, loc.lat, loc.lng, loc.accuracy ?? null, at],
  );
  if (r.rowCount === 0) {
    const t = (await ctx.db.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId])).rows[0];
    if (!t || t.user_id !== userId) throw notFound("trip_not_found");
    if (t.ended_at) throw conflict("trip_ended");
    // otherwise an older point arrived late: ignore it
  }
}

/** Ends the trip and forgets where she went: nothing about a finished trip is kept. */
const END_SQL = `UPDATE trips SET ended_at = now(), end_reason = $2, alert_id = $3, note = NULL, vehicle = NULL, vehicle_photo = NULL, vehicle_photo_mime = NULL,
  last_lat = NULL, last_lng = NULL, last_accuracy = NULL, last_located_at = NULL WHERE id = $1`;

const info = (t: TripRow): TripInfo => ({ note: t.note, vehicle: t.vehicle, startedAt: iso(t.started_at), dueAt: iso(t.due_at) });

function lastLocation(t: TripRow): LocationInput | undefined {
  if (t.last_lat === null || t.last_lng === null || !t.last_located_at) return undefined;
  return { lat: t.last_lat, lng: t.last_lng, accuracy: t.last_accuracy ?? undefined, recordedAt: iso(t.last_located_at) };
}

/**
 * "I'm here" or "Cancel trip". With an alert PIN, the duress PIN makes it look exactly the same
 * on her phone, while an alert starts quietly for her people.
 * Returns the id of a silent alert, so her phone can keep sending its location without showing it.
 */
export async function endTrip(
  ctx: Ctx,
  req: FastifyRequest,
  userId: string,
  tripId: string,
  input: { reason: "arrived" | "cancelled"; pin?: string; password?: string },
): Promise<{ silentAlertId: string | null }> {
  const result = await checkAlertPin(ctx, req, userId, input);
  let silentAlertId: string | null = null;
  await tx(ctx.db, async (c) => {
    const t = await lockOwnTrip(c, tripId, userId);
    if (result === "duress") {
      // startAlert uses its own connection; this transaction keeps the trip locked meanwhile,
      // so the overdue job can't start a second alert at the same moment.
      // Quiet start: duressAlert warns everyone at once with the "may be forced" message.
      const r = await startAlert(ctx, { userId, source: "trip_timer", location: lastLocation(t), trip: info(t), quiet: true });
      await platePhotoToAlert(ctx, c, t, r.alert.id);
      await duressAlert(ctx, r.alert.id);
      silentAlertId = r.alert.id;
      await c.query(END_SQL, [t.id, input.reason, r.alert.id]);
    } else {
      await c.query(END_SQL, [t.id, input.reason, null]);
    }
  });
  // After the duress PIN her people get the warning instead; "arrived" would be a lie.
  if (!silentAlertId)
    await tellFollowers(ctx, tripId, input.reason).catch((err) => ctx.log(`trip followers: ${(err as Error).message}`));
  return { silentAlertId };
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

async function openTripFor(db: Queryable, tripId: string, dueAt: string, lock = false): Promise<TripRow | null> {
  const t = (await db.query<TripRow>(`SELECT * FROM trips WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [tripId])).rows[0];
  if (!t || t.ended_at || iso(t.due_at) !== dueAt) return null; // ended, or extended since
  return t;
}

/** Her sharing time is over: it just ends. Her phone and their pages see it on the next look. */
export async function shareEnd(ctx: Ctx, tripId: string, dueAt: string): Promise<void> {
  await tx(ctx.db, async (c) => {
    const t = await openTripFor(c, tripId, dueAt, true);
    if (!t || t.kind !== "share") return;
    await c.query(END_SQL, [t.id, "expired", null]);
  });
}

/** Time is up: remind her on her phone. Her people are alerted after the grace time. */
export async function tripDue(ctx: Ctx, tripId: string, dueAt: string): Promise<void> {
  const t = await openTripFor(ctx.db, tripId, dueAt);
  if (!t || t.kind !== "trip" || t.reminded_at) return;
  await ctx.db.query("UPDATE trips SET reminded_at = now() WHERE id = $1", [t.id]);
  const lang = (await ctx.db.query<{ language: string }>("SELECT language FROM users WHERE id = $1", [t.user_id])).rows[0]?.language;
  const min = Math.round(t.grace_sec / 60);
  await ctx.push
    .toUser(t.user_id, {
      title: lang === "bn" ? "আপনি কি পৌঁছেছেন?" : "Did you get there?",
      body:
        lang === "bn"
          ? `SafeMate খুলে "পৌঁছেছি" চাপুন। না চাপলে ${min} মিনিট পর আপনার প্রিয়জনদের জানানো হবে।`
          : `Open SafeMate and tap "I'm here". If you don't, your people are alerted in ${min} minutes.`,
      url: "/",
      tag: `trip-${t.id}`,
      requireInteraction: true,
    })
    .catch((err) => ctx.log(`trip reminder push failed: ${(err as Error).message}`));
}

/** She did not check in: start an alert for her, with the last place her phone reported. */
export async function tripOverdue(ctx: Ctx, tripId: string, dueAt: string): Promise<void> {
  await tx(ctx.db, async (c) => {
    const t = await openTripFor(c, tripId, dueAt, true);
    if (!t || t.kind !== "trip") return;
    // If this fails, the transaction rolls back and the job runs again (an open alert is reused).
    const r = await startAlert(ctx, { userId: t.user_id, source: "trip_timer", location: lastLocation(t), trip: info(t) });
    await platePhotoToAlert(ctx, c, t, r.alert.id);
    await c.query(END_SQL, [t.id, "alerted", r.alert.id]);
  });
}

// ---------------------------------------------------------------------------
// Number plate photo
// ---------------------------------------------------------------------------

/** When the trip turns into an alert, the plate photo becomes one of its photos (before END_SQL forgets it). */
async function platePhotoToAlert(ctx: Ctx, c: Queryable, t: TripRow, alertId: string): Promise<void> {
  if (!t.vehicle_photo || !t.vehicle_photo_mime) return;
  const data = ctx.keys.openBytes(t.vehicle_photo, plateAad(t.id));
  const id = randomUUID();
  await c.query("INSERT INTO alert_photos(id, alert_id, mime, bytes, data) VALUES ($1, $2, $3, $4, $5)", [
    id,
    alertId,
    t.vehicle_photo_mime,
    data.length,
    ctx.keys.sealBytes(data, photoAad(alertId, id)),
  ]);
}

/** A photo of the number plate for her open trip (already shrunk by her phone). Replaces an earlier one. */
export async function setTripPhoto(ctx: Ctx, userId: string, tripId: string, p: { mime: string; data: Buffer }): Promise<void> {
  if (p.data.length === 0 || p.data.length > PHOTO_MAX_BYTES) throw badRequest("photo_size");
  const r = await ctx.db.query(
    "UPDATE trips SET vehicle_photo = $3, vehicle_photo_mime = $4 WHERE id = $1 AND user_id = $2 AND ended_at IS NULL",
    [tripId, userId, ctx.keys.sealBytes(p.data, plateAad(tripId)), p.mime],
  );
  if (!r.rowCount) throw notFound("trip_not_found");
}

/** The plate photo while the trip is on. `userId` = hers; otherwise a follower who has the link. */
export async function readTripPhoto(ctx: Ctx, tripId: string, userId?: string): Promise<{ mime: string; data: Buffer }> {
  const t = (
    await ctx.db.query<{ vehicle_photo: Buffer | null; vehicle_photo_mime: string | null }>(
      "SELECT vehicle_photo, vehicle_photo_mime FROM trips WHERE id = $1 AND ended_at IS NULL AND ($2::uuid IS NULL OR user_id = $2)",
      [tripId, userId ?? null],
    )
  ).rows[0];
  if (!t?.vehicle_photo || !t.vehicle_photo_mime) throw notFound("photo_not_found");
  return { mime: t.vehicle_photo_mime, data: ctx.keys.openBytes(t.vehicle_photo, plateAad(tripId)) };
}

/** Follower link → trip id, only while the trip is on. */
export async function followTripId(ctx: Ctx, token: string): Promise<string | null> {
  const id = ctx.keys.verifyLink("follow", token);
  if (!id) return null;
  const r = await ctx.db.query<{ trip_id: string }>(
    "SELECT f.trip_id FROM trip_followers f JOIN trips t ON t.id = f.trip_id WHERE f.id = $1 AND t.ended_at IS NULL",
    [id],
  );
  return r.rows[0]?.trip_id ?? null;
}
