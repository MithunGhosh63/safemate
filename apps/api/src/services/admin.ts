import type { AdminStats } from "@safemate/shared";
import { normalizeBdPhone } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { readBackupStatus } from "./backup.ts";
import { recentClientErrors } from "./clientErrors.ts";

/**
 * The operator's page: how SafeMate is used and whether the server is healthy.
 * Counts only: no names, numbers, notes or locations of anyone.
 * Admins are the accounts whose numbers are in ADMIN_PHONES.
 */

export function adminIndexes(ctx: Ctx): Buffer[] {
  return ctx.config.adminPhones
    .map((p) => normalizeBdPhone(p))
    .filter((p): p is string => !!p)
    .map((p) => ctx.keys.phoneIdx(p));
}

export async function isAdmin(ctx: Ctx, userId: string): Promise<boolean> {
  const idx = adminIndexes(ctx);
  if (!idx.length) return false;
  const r = await ctx.db.query("SELECT 1 FROM users WHERE id = $1 AND phone_idx = ANY($2::bytea[])", [userId, idx]);
  return r.rowCount === 1;
}

const started = Date.now();

export async function adminStats(ctx: Ctx): Promise<AdminStats> {
  const q = async <T>(sql: string, params: unknown[] = []) => (await ctx.db.query(sql, params)).rows[0] as T;
  const users = await q<{ total: number; new7: number; active7: number; with_people: number; with_push: number }>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new7,
       (SELECT count(DISTINCT user_id)::int FROM sessions WHERE last_seen_at > now() - interval '7 days') AS active7,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM contacts c WHERE c.user_id = u.id))::int AS with_people,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = u.id))::int AS with_push
     FROM users u`,
  );
  const contacts = await q<{ total: number; reachable: number }>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.contact_id = c.id))::int AS reachable
     FROM contacts c`,
  );
  const alerts = await q<{
    real7: number;
    test7: number;
    trip7: number;
    device7: number;
    open: number;
    answered7: number;
    median_answer_s: number | null;
  }>(
    `WITH a AS (SELECT * FROM alerts WHERE started_at > now() - interval '7 days'),
          firsts AS (
            SELECT a.id, min(ac.ack_at) - a.started_at AS wait FROM a JOIN alert_contacts ac ON ac.alert_id = a.id
            WHERE ac.ack_type = 'coming' AND a.source NOT IN ('app_test', 'device_test') GROUP BY a.id, a.started_at)
     SELECT
       count(*) FILTER (WHERE source NOT IN ('app_test', 'device_test'))::int AS real7,
       count(*) FILTER (WHERE source IN ('app_test', 'device_test'))::int AS test7,
       count(*) FILTER (WHERE source = 'trip_timer')::int AS trip7,
       count(*) FILTER (WHERE source LIKE 'device%')::int AS device7,
       (SELECT count(*)::int FROM alerts WHERE status <> 'resolved') AS open,
       (SELECT count(*)::int FROM firsts) AS answered7,
       (SELECT extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY wait))::int FROM firsts) AS median_answer_s
     FROM a`,
  );
  const use = await q<{ trips7: number; asks7: number; devices: number; audio7: number }>(
    `SELECT (SELECT count(*)::int FROM trips WHERE started_at > now() - interval '7 days') AS trips7,
       (SELECT count(*)::int FROM locate_requests WHERE asked_at > now() - interval '7 days') AS asks7,
       (SELECT count(*)::int FROM devices WHERE revoked_at IS NULL) AS devices,
       (SELECT count(DISTINCT alert_id)::int FROM alert_audio WHERE created_at > now() - interval '7 days') AS audio7`,
  );
  const server = await q<{ late: number; sms_today: number; db_bytes: string }>(
    `SELECT (SELECT count(*)::int FROM jobs WHERE done_at IS NULL AND run_at < now() - interval '2 minutes') AS late,
       (SELECT count(*)::int FROM sms_log WHERE ok AND created_at > now() - interval '1 day') AS sms_today,
       pg_database_size(current_database())::text AS db_bytes`,
  );
  return {
    at: new Date().toISOString(),
    users: { total: users.total, new7: users.new7, active7: users.active7, withPeople: users.with_people, withPush: users.with_push },
    contacts: { total: contacts.total, reachable: contacts.reachable },
    alerts: {
      real7: alerts.real7,
      test7: alerts.test7,
      trip7: alerts.trip7,
      device7: alerts.device7,
      open: alerts.open,
      answered7: alerts.answered7,
      medianAnswerSec: alerts.median_answer_s,
    },
    use: { trips7: use.trips7, asks7: use.asks7, devices: use.devices, audioAlerts7: use.audio7 },
    server: {
      upSec: Math.round((Date.now() - started) / 1000),
      lateJobs: server.late,
      dbBytes: Number(server.db_bytes),
      pushOn: ctx.push.enabled,
      smsOn: ctx.sms.enabled,
      smsToday: server.sms_today,
      smsDailyLimit: ctx.config.sms.dailyLimit,
      backupsOn: !!ctx.config.backup.dir,
      lastBackup: await readBackupStatus(ctx.db),
    },
    errors: await recentClientErrors(ctx),
  };
}
