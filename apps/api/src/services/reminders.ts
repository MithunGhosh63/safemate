import type { Ctx } from "../ctx.ts";

/**
 * A safety button is only trusted once tried, and things change: a contact gets a new number,
 * notifications get turned off, the app gets uninstalled. So once a month without a test alert,
 * her phones get one quiet reminder to send one (it shows TEST and goes no further).
 *
 * At most once in 30 days, only to phones with notifications on, never during an alert or a
 * trip, and only in the daytime in Bangladesh (10:00–20:00), so it never wakes her at night.
 */
const EVERY_DAYS = 30;
const BATCH = 200;

export function isDaytimeInDhaka(now: Date): boolean {
  const hour = (now.getUTCHours() + 6) % 24; // Asia/Dhaka is UTC+6 all year
  return hour >= 10 && hour < 20;
}

export async function remindTests(ctx: Ctx, now = new Date()): Promise<number> {
  if (!isDaytimeInDhaka(now)) return 0;
  const r = await ctx.db.query<{ id: string }>(
    `SELECT u.id FROM users u
     WHERE u.created_at < $1::timestamptz - make_interval(days => $2)
       AND (u.test_reminded_at IS NULL OR u.test_reminded_at < $1::timestamptz - make_interval(days => $2))
       AND COALESCE((SELECT max(started_at) FROM alerts a WHERE a.user_id = u.id AND a.source IN ('app_test', 'device_test')), u.created_at)
           < $1::timestamptz - make_interval(days => $2)
       AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.user_id = u.id AND a.status <> 'resolved')
       AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.user_id = u.id AND t.ended_at IS NULL)
     ORDER BY u.test_reminded_at NULLS FIRST
     LIMIT $3`,
    [now.toISOString(), EVERY_DAYS, BATCH],
  );
  for (const { id } of r.rows) {
    // Marked first: a failed push is not retried until next month.
    await ctx.db.query("UPDATE users SET test_reminded_at = $2 WHERE id = $1", [id, now.toISOString()]);
    void ctx.push
      .toUser(id, {
        title: "Time for a SafeMate check",
        body: "A month has passed. Send a test alert to be sure your people still get it (it shows TEST). এক মাস হয়ে গেছে, একবার টেস্ট অ্যালার্ট পাঠান।",
        url: "/",
        tag: "test-reminder",
      })
      .catch(() => {});
  }
  if (r.rows.length) ctx.log(`reminders: ${r.rows.length} test reminders sent`);
  return r.rows.length;
}
