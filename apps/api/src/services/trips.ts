import type { LocationInput, Trip, TripInfo } from "@safemate/shared";
import { TRIP_GRACE_SEC, TRIP_MAX_HOURS } from "@safemate/shared";
import type { FastifyRequest } from "fastify";
import type { Ctx } from "../ctx.ts";
import { tx, type Queryable } from "../db/pool.ts";
import { badRequest, conflict, notFound } from "../lib/http.ts";
import { duressAlert, startAlert } from "./alerts.ts";
import { enqueueJob } from "./jobs.ts";
import { checkAlertPin } from "./pin.ts";

/**
 * Safe trip ("check-in timer"). She says how long she needs. At that time her phone gets a
 * reminder; if she still has not checked in `grace_sec` later, the server starts an alert with
 * the last place her phone reported. It works even if her phone is off, lost or taken, because
 * the timer runs on the server.
 */

interface TripRow {
  id: string;
  user_id: string;
  note: string | null;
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

function toTrip(r: TripRow): Trip {
  return {
    id: r.id,
    note: r.note,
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

/** Both jobs carry the due time they were made for; after an extension they do nothing. */
async function scheduleJobs(db: Queryable, t: TripRow): Promise<void> {
  const due = new Date(t.due_at);
  const payload = { tripId: t.id, dueAt: iso(t.due_at) };
  await enqueueJob(db, "trip_due", payload, due);
  await enqueueJob(db, "trip_overdue", payload, new Date(due.getTime() + t.grace_sec * 1000));
}

export async function getOpenTrip(db: Queryable, userId: string): Promise<Trip | null> {
  const r = await db.query<TripRow>("SELECT * FROM trips WHERE user_id = $1 AND ended_at IS NULL", [userId]);
  return r.rows[0] ? toTrip(r.rows[0]) : null;
}

export async function startTrip(
  ctx: Ctx,
  userId: string,
  input: { minutes: number; note?: string; location?: LocationInput },
): Promise<Trip> {
  return tx(ctx.db, async (c) => {
    await c.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const open = await c.query("SELECT 1 FROM trips WHERE user_id = $1 AND ended_at IS NULL", [userId]);
    if (open.rowCount) throw conflict("trip_active");
    const loc = input.location;
    const t = (
      await c.query<TripRow>(
        `INSERT INTO trips(user_id, note, due_at, grace_sec, last_lat, last_lng, last_accuracy, last_located_at)
         VALUES ($1, $2, now() + make_interval(mins => $3::int), $4::int, $5, $6, $7, CASE WHEN $5::float8 IS NULL THEN NULL ELSE now() END)
         RETURNING *`,
        [userId, input.note || null, input.minutes, TRIP_GRACE_SEC, loc?.lat ?? null, loc?.lng ?? null, loc?.accuracy ?? null],
      )
    ).rows[0]!;
    await scheduleJobs(c, t);
    return toTrip(t);
  });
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
    return toTrip(t);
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
const END_SQL = `UPDATE trips SET ended_at = now(), end_reason = $2, alert_id = $3, note = NULL,
  last_lat = NULL, last_lng = NULL, last_accuracy = NULL, last_located_at = NULL WHERE id = $1`;

const info = (t: TripRow): TripInfo => ({ note: t.note, startedAt: iso(t.started_at), dueAt: iso(t.due_at) });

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
      await duressAlert(ctx, r.alert.id);
      silentAlertId = r.alert.id;
      await c.query(END_SQL, [t.id, input.reason, r.alert.id]);
    } else {
      await c.query(END_SQL, [t.id, input.reason, null]);
    }
  });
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

/** Time is up: remind her on her phone. Her people are alerted after the grace time. */
export async function tripDue(ctx: Ctx, tripId: string, dueAt: string): Promise<void> {
  const t = await openTripFor(ctx.db, tripId, dueAt);
  if (!t || t.reminded_at) return;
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
    if (!t) return;
    // If this fails, the transaction rolls back and the job runs again (an open alert is reused).
    const r = await startAlert(ctx, { userId: t.user_id, source: "trip_timer", location: lastLocation(t), trip: info(t) });
    await c.query(END_SQL, [t.id, "alerted", r.alert.id]);
  });
}
