import { randomUUID } from "node:crypto";
import type { AlertPhoto } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import type { Queryable } from "../db/pool.ts";
import { badRequest, conflict, notFound } from "../lib/http.ts";
import { publish } from "./realtime.ts";

/**
 * Photos taken during an alert. Her phone shrinks them first (about 1600 px, JPEG), so each is
 * a few hundred KB. Encrypted at rest, 20 per alert at most, deleted 30 days after the alert.
 */
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export const PHOTO_MAX_PER_ALERT = 20;
const MIMES = ["image/jpeg", "image/webp", "image/png"];

export const photoAad = (alertId: string, photoId: string) => `photo:${alertId}:${photoId}`;
/** A safe trip's number plate photo (trips.vehicle_photo). */
export const plateAad = (tripId: string) => `trip-plate:${tripId}`;

export function photoMime(contentType: string | undefined): string | null {
  const base = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  return MIMES.includes(base) ? base : null;
}

interface Row {
  id: string;
  created_at: string;
  bytes: number;
}
const toPhoto = (r: Row): AlertPhoto => ({ id: r.id, at: r.created_at, bytes: r.bytes });

export async function addPhoto(ctx: Ctx, userId: string, alertId: string, p: { mime: string; data: Buffer }): Promise<AlertPhoto> {
  if (p.data.length === 0 || p.data.length > PHOTO_MAX_BYTES) throw badRequest("photo_size");
  const a = (await ctx.db.query<{ user_id: string; status: string }>("SELECT user_id, status FROM alerts WHERE id = $1", [alertId]))
    .rows[0];
  if (!a || a.user_id !== userId) throw notFound("alert_not_found");
  if (a.status === "resolved") throw conflict("alert_resolved");
  const n = (await ctx.db.query<{ n: number }>("SELECT count(*)::int AS n FROM alert_photos WHERE alert_id = $1", [alertId])).rows[0]!
    .n;
  if (n >= PHOTO_MAX_PER_ALERT) throw conflict("photo_limit");
  const id = randomUUID();
  const r = await ctx.db.query<Row>(
    "INSERT INTO alert_photos(id, alert_id, mime, bytes, data) VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at, bytes",
    [id, alertId, p.mime, p.data.length, ctx.keys.sealBytes(p.data, photoAad(alertId, id))],
  );
  await ctx.db.query("INSERT INTO alert_events(alert_id, type, data) VALUES ($1, 'photo_added', '{}')", [alertId]);
  await publish(ctx.db, { alertId, userId, kind: "photo" });
  return toPhoto(r.rows[0]!);
}

/** Photos of an alert, oldest first. `before` hides later ones (duress masking). */
export async function listPhotos(db: Queryable, alertId: string, before?: string | null): Promise<AlertPhoto[]> {
  const r = await db.query<Row>(
    `SELECT id, created_at, bytes FROM alert_photos WHERE alert_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2)
     ORDER BY created_at`,
    [alertId, before ?? null],
  );
  return r.rows.map(toPhoto);
}

export async function readPhoto(ctx: Ctx, alertId: string, photoId: string): Promise<{ mime: string; data: Buffer; at: string }> {
  if (!/^[0-9a-f-]{36}$/.test(photoId)) throw notFound("photo_not_found");
  const r = await ctx.db.query<{ mime: string; data: Buffer; created_at: string }>(
    "SELECT mime, data, created_at FROM alert_photos WHERE id = $1 AND alert_id = $2",
    [photoId, alertId],
  );
  const p = r.rows[0];
  if (!p) throw notFound("photo_not_found");
  return { mime: p.mime, at: p.created_at, data: ctx.keys.openBytes(p.data, photoAad(alertId, photoId)) };
}

export async function purgeOldPhotos(db: Queryable, days = 30): Promise<number> {
  const r = await db.query(
    `DELETE FROM alert_photos WHERE alert_id IN (
       SELECT id FROM alerts WHERE status = 'resolved' AND resolved_at < now() - ($1 || ' days')::interval)`,
    [String(days)],
  );
  return r.rowCount ?? 0;
}
