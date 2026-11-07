import type { Ctx } from "./ctx.ts";
import { escalate, purgeOldLocations } from "./services/alerts.ts";
import { purgeOldAudio } from "./services/audio.ts";
import { purgeLocate } from "./services/locate.ts";
import { remindTests } from "./services/reminders.ts";
import { listBackups, makeBackup, saveBackupStatus } from "./services/backup.ts";
import { enqueueJob } from "./services/jobs.ts";
import { shareEnd, tripDue, tripOverdue } from "./services/trips.ts";
import { purgeOldPhotos } from "./services/photos.ts";
import { askCheckins, checkinStep } from "./services/checkins.ts";
import { purgeOldMessages } from "./services/messages.ts";

/** Registers background job handlers and the periodic cleanup. */
export function setupJobs(ctx: Ctx): void {
  ctx.jobs.on("escalate", async (p) => {
    await escalate(ctx, String(p.alertId), Number(p.expectedLevel));
  });

  ctx.jobs.on("trip_due", async (p) => {
    await tripDue(ctx, String(p.tripId), String(p.dueAt));
  });
  ctx.jobs.on("trip_overdue", async (p) => {
    await tripOverdue(ctx, String(p.tripId), String(p.dueAt));
  });
  ctx.jobs.on("share_end", async (p) => {
    await shareEnd(ctx, String(p.tripId), String(p.dueAt));
  });

  ctx.jobs.on("checkin", async (p) => {
    await checkinStep(ctx, String(p.checkinId), String(p.dueAt), String(p.step));
  });
  // Every minute: ask everyone whose daily check-in time has come.
  ctx.jobs.on("checkin_tick", async () => {
    try {
      await askCheckins(ctx);
    } finally {
      await enqueueJob(ctx.db, "checkin_tick", {}, new Date(Date.now() + 60_000));
    }
  });

  ctx.jobs.on("cleanup", async () => {
    await ctx.db.query("DELETE FROM device_nonces WHERE seen_at < now() - interval '15 minutes'");
    await ctx.db.query("DELETE FROM sessions WHERE expires_at < now()");
    await ctx.db.query("DELETE FROM login_failures WHERE failed_at < now() - interval '1 day'");
    await ctx.db.query("DELETE FROM jobs WHERE done_at < now() - interval '7 days'");
    await ctx.db.query("DELETE FROM phone_codes WHERE created_at < now() - interval '1 day'");
    await ctx.db.query("DELETE FROM sms_log WHERE created_at < now() - interval '90 days'");
    // Sign-in and security records: 180 days, as the privacy page says.
    await ctx.db.query("DELETE FROM security_events WHERE at < now() - interval '180 days'");
    await ctx.db.query("DELETE FROM trips WHERE ended_at < now() - interval '30 days'");
    await ctx.db.query("DELETE FROM checkins WHERE day < current_date - 30");
    // Feed posts an admin turned down are kept a week so she can read why, then deleted.
    await ctx.db.query("DELETE FROM feed_posts WHERE status = 'rejected' AND reviewed_at < now() - interval '7 days'");
    await purgeOldMessages(ctx);
    await purgeOldAudio(ctx.db, 30);
    await purgeOldPhotos(ctx.db, 30);
    await purgeLocate(ctx);
    await remindTests(ctx);
    await ctx.db.query("DELETE FROM client_errors WHERE last_at < now() - interval '30 days'");
    const purged = await purgeOldLocations(ctx.db, 30);
    if (purged) ctx.log(`cleanup: removed location trails of ${purged} old alerts`);
    await enqueueJob(ctx.db, "cleanup", {}, new Date(Date.now() + 10 * 60_000));
  });
}

/** Daily backup (laptop setups; Docker has its own backup service and turns this off). */
export function registerBackupJob(ctx: Ctx): void {
  const b = ctx.config.backup;
  if (!b.dir) return;
  ctx.jobs.on("backup", async () => {
    const s = await makeBackup({ databaseUrl: ctx.config.databaseUrl, ...b });
    await saveBackupStatus(ctx.db, s);
    ctx.log(s.ok ? `[backup] ok ${s.file} (${Math.round((s.bytes ?? 0) / 1024)} KB)` : `[backup] FAILED: ${s.error}`);
    // A failed backup is tried again in an hour, a good one in a day.
    await enqueueJob(ctx.db, "backup", {}, new Date(Date.now() + (s.ok ? 24 * 3600_000 : 3600_000)));
  });
}

/**
 * Exactly one future backup job. After the laptop was off for a while, the next backup is due
 * a day after the newest file, or in a minute if that has passed.
 */
export async function ensureBackupScheduled(ctx: Ctx): Promise<void> {
  if (!ctx.config.backup.dir) return;
  const r = await ctx.db.query("SELECT 1 FROM jobs WHERE kind = 'backup' AND done_at IS NULL LIMIT 1");
  if (r.rowCount) return;
  const newest = (await listBackups(ctx.config.backup.dir))[0];
  const due = Math.max(Date.now() + 60_000, (newest?.at.getTime() ?? 0) + 24 * 3600_000);
  await enqueueJob(ctx.db, "backup", {}, new Date(due));
}

/** Make sure exactly one future cleanup job (and one check-in tick) exists. */
export async function ensureCleanupScheduled(ctx: Ctx): Promise<void> {
  for (const kind of ["cleanup", "checkin_tick"]) {
    const r = await ctx.db.query("SELECT 1 FROM jobs WHERE kind = $1 AND done_at IS NULL LIMIT 1", [kind]);
    if (r.rowCount === 0) await enqueueJob(ctx.db, kind, {});
  }
}
