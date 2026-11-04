import type { AudioClip } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import type { Queryable } from "../db/pool.ts";
import { HttpError, badRequest, conflict, notFound } from "../lib/http.ts";
import { publish } from "./realtime.ts";

/**
 * Sound her phone records during an alert (she turns it on in Settings). Clips of about 30 s,
 * encrypted at rest, at most 30 minutes per alert, deleted 30 days after the alert ends.
 */
export const AUDIO_MAX_CLIPS = 60;
export const AUDIO_MAX_BYTES = 512 * 1024;
const MIMES = ["audio/webm", "audio/ogg", "audio/mp4"];

const aad = (alertId: string, seq: number) => `audio:${alertId}:${seq}`;

/** The browser's recording format, or null if it isn't one we keep. */
export function audioMime(contentType: string | undefined): string | null {
  const base = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  return MIMES.includes(base) ? base : null;
}

interface ClipRow {
  id: string;
  seq: number;
  created_at: string;
  duration_ms: number;
}
const toClip = (r: ClipRow): AudioClip => ({
  id: String(r.id),
  seq: r.seq,
  at: new Date(r.created_at).toISOString(),
  durationMs: r.duration_ms,
});

export async function addClip(
  ctx: Ctx,
  userId: string,
  alertId: string,
  clip: { seq: number; durationMs: number; mime: string; data: Buffer },
): Promise<AudioClip> {
  if (!Number.isInteger(clip.seq) || clip.seq < 0 || clip.seq >= AUDIO_MAX_CLIPS) throw conflict("audio_limit");
  if (!Number.isInteger(clip.durationMs) || clip.durationMs < 200 || clip.durationMs > 65_000) throw badRequest("audio_duration");
  if (clip.data.length === 0 || clip.data.length > AUDIO_MAX_BYTES) throw badRequest("audio_size");

  const a = (
    await ctx.db.query<{ user_id: string; status: string; record_audio: boolean }>(
      "SELECT a.user_id, a.status, u.record_audio FROM alerts a JOIN users u ON u.id = a.user_id WHERE a.id = $1",
      [alertId],
    )
  ).rows[0];
  if (!a || a.user_id !== userId) throw notFound("alert_not_found");
  if (a.status === "resolved") throw conflict("alert_resolved");
  if (!a.record_audio) throw new HttpError(403, "audio_off");

  const inserted = await ctx.db.query<ClipRow>(
    `INSERT INTO alert_audio(alert_id, seq, mime, duration_ms, data) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (alert_id, seq) DO NOTHING RETURNING id, seq, created_at, duration_ms`,
    [alertId, clip.seq, clip.mime, clip.durationMs, ctx.keys.sealBytes(clip.data, aad(alertId, clip.seq))],
  );
  // A retried upload of the same clip: answer with the one already stored.
  const row =
    inserted.rows[0] ??
    (
      await ctx.db.query<ClipRow>("SELECT id, seq, created_at, duration_ms FROM alert_audio WHERE alert_id = $1 AND seq = $2", [
        alertId,
        clip.seq,
      ])
    ).rows[0]!;
  if (inserted.rows[0] && clip.seq === 0) {
    await ctx.db.query("INSERT INTO alert_events(alert_id, type, data) VALUES ($1, 'audio_started', '{}')", [alertId]);
  }
  if (inserted.rows[0]) await publish(ctx.db, { alertId, userId, kind: "audio" });
  return toClip(row);
}

/** Clips of an alert, oldest first. `before` hides clips made after that moment (duress masking). */
export async function listClips(db: Queryable, alertId: string, before?: string | null): Promise<AudioClip[]> {
  const r = await db.query<ClipRow>(
    `SELECT id, seq, created_at, duration_ms FROM alert_audio
     WHERE alert_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2) ORDER BY seq`,
    [alertId, before ?? null],
  );
  return r.rows.map(toClip);
}

/** One clip, decrypted. */
export async function readClip(ctx: Ctx, alertId: string, clipId: string): Promise<{ mime: string; data: Buffer; seq: number }> {
  if (!/^\d{1,18}$/.test(clipId)) throw notFound("clip_not_found");
  const r = await ctx.db.query<{ seq: number; mime: string; data: Buffer }>(
    "SELECT seq, mime, data FROM alert_audio WHERE id = $1 AND alert_id = $2",
    [clipId, alertId],
  );
  const c = r.rows[0];
  if (!c) throw notFound("clip_not_found");
  return { mime: c.mime, seq: c.seq, data: ctx.keys.openBytes(c.data, aad(alertId, c.seq)) };
}

/** Same retention as the location trail: gone 30 days after the alert ended. */
export async function purgeOldAudio(db: Queryable, days = 30): Promise<number> {
  const r = await db.query(
    `DELETE FROM alert_audio WHERE alert_id IN (
       SELECT id FROM alerts WHERE status = 'resolved' AND resolved_at < now() - ($1 || ' days')::interval)`,
    [String(days)],
  );
  return r.rowCount ?? 0;
}
