import type { Ctx } from "../ctx.ts";
import { getAlertDetail, listAlerts } from "./alerts.ts";
import { getMe } from "./auth.ts";
import { listDevices } from "./devices.ts";
import { deviceOf } from "./sessions.ts";

/**
 * Everything SafeMate keeps about her, as one JSON file (the privacy page promises this).
 * Alerts come exactly as her own history shows them, so a silent duress alert looks ended here
 * too. Sound clips are listed (time and length); she downloads the sound itself from History.
 */
export async function exportMyData(ctx: Ctx, userId: string) {
  const me = await getMe(ctx, userId);
  const contacts = await ctx.db.query<{
    name: string;
    phone_enc: Buffer;
    relation: string | null;
    priority: number;
    created_at: string;
  }>("SELECT name, phone_enc, relation, priority, created_at FROM contacts WHERE user_id = $1 ORDER BY priority", [userId]);
  const alerts = [];
  for (const a of await listAlerts(ctx.db, userId, 10_000)) {
    const d = await getAlertDetail(ctx, a.id, userId);
    if (d) alerts.push({ ...d, contacts: d.contacts.map(({ watchUrl: _w, helperLocation: _h, ...c }) => c) });
  }
  const trips = await ctx.db.query(
    "SELECT kind, started_at, due_at, ended_at, end_reason, note FROM trips WHERE user_id = $1 ORDER BY started_at DESC",
    [userId],
  );
  const messages = await ctx.db.query(
    `SELECT m.alert_id, m.trip_id, m.sender_name, m.body, m.created_at FROM messages m
     LEFT JOIN alerts a ON a.id = m.alert_id LEFT JOIN trips t ON t.id = m.trip_id
     WHERE a.user_id = $1 OR t.user_id = $1 ORDER BY m.id`,
    [userId],
  );
  const feedPosts = await ctx.db.query(
    `SELECT category, body, area, happened, status, reject_reason, created_at, published_at, (photo IS NOT NULL) AS photo
     FROM feed_posts WHERE author_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  const feedComments = await ctx.db.query(
    "SELECT post_id, body, status, created_at FROM feed_comments WHERE author_id = $1 ORDER BY id DESC",
    [userId],
  );
  const checkins = await ctx.db.query(
    "SELECT day, asked_at, answer, answered_at, snoozes, (alert_id IS NOT NULL) AS alerted FROM checkins WHERE user_id = $1 ORDER BY day DESC",
    [userId],
  );
  const sessions = await ctx.db.query<{ user_agent: string | null; ip: string | null; created_at: string; last_seen_at: string }>(
    "SELECT user_agent, ip, created_at, last_seen_at FROM sessions WHERE user_id = $1 ORDER BY last_seen_at DESC",
    [userId],
  );
  const security = await ctx.db.query<{ type: string; at: string }>(
    "SELECT type, at FROM security_events WHERE user_id = $1 ORDER BY at DESC",
    [userId],
  );
  return {
    about:
      "Everything SafeMate keeps about your account, as of exportedAt. Phone numbers are stored encrypted; they are shown here in full.",
    exportedAt: new Date().toISOString(),
    account: me,
    trustedPeople: contacts.rows.map((c) => ({
      name: c.name,
      phone: ctx.keys.openPhone(c.phone_enc),
      relation: c.relation,
      order: c.priority,
      addedAt: c.created_at,
    })),
    alerts,
    safeTrips: trips.rows,
    dailyCheckins: checkins.rows,
    messages: messages.rows,
    feedPosts: feedPosts.rows,
    feedComments: feedComments.rows,
    devices: await listDevices(ctx.db, userId),
    signedIn: sessions.rows.map((s) => ({
      ...deviceOf(s.user_agent),
      ip: s.ip,
      signedInAt: s.created_at,
      lastActiveAt: s.last_seen_at,
    })),
    securityRecords: security.rows,
  };
}
