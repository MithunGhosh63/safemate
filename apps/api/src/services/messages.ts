import type { ChatMessage, ChatView } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { conflict, notFound } from "../lib/http.ts";
import { sealName } from "../lib/names.ts";
import { watchUrl } from "./alerts.ts";
import { publish } from "./realtime.ts";
import { followUrl } from "./trips.ts";

/**
 * Messages between her and her people while an alert or a safe trip is on: one small group
 * thread per alert or trip. Read-only once it ends, and closed during a duress alert (her phone
 * must show nothing, and a reply must not reach it). Her messages notify her people; theirs
 * notify her.
 */
export type Thread = { kind: "alert"; id: string } | { kind: "trip"; id: string };
/** who is reading or writing: her, or one of her people (an alert_contacts or trip_followers row) */
export type Viewer = { her: true } | { her: false; senderId: string };

const MAX_PER_THREAD = 300;

interface ThreadInfo {
  userId: string;
  ownerName: string;
  open: boolean;
  /** a duress alert: nothing shows, nothing is sent */
  hidden: boolean;
}

async function threadInfo(ctx: Ctx, t: Thread): Promise<ThreadInfo | null> {
  if (t.kind === "alert") {
    const r = await ctx.db.query<{ user_id: string; status: string; hidden_from_owner: boolean; name: string }>(
      "SELECT a.user_id, a.status, a.hidden_from_owner, u.name FROM alerts a JOIN users u ON u.id = a.user_id WHERE a.id = $1",
      [t.id],
    );
    const a = r.rows[0];
    if (!a) return null;
    return {
      userId: a.user_id,
      ownerName: a.name,
      open: a.status !== "resolved" && !a.hidden_from_owner,
      hidden: a.hidden_from_owner,
    };
  }
  const r = await ctx.db.query<{ user_id: string; ended_at: string | null; name: string }>(
    "SELECT t.user_id, t.ended_at, u.name FROM trips t JOIN users u ON u.id = t.user_id WHERE t.id = $1",
    [t.id],
  );
  const tr = r.rows[0];
  if (!tr) return null;
  return { userId: tr.user_id, ownerName: tr.name, open: !tr.ended_at, hidden: false };
}

/** The thread for her own alert or trip (null if it isn't hers). */
export async function ownThread(ctx: Ctx, userId: string, t: Thread): Promise<boolean> {
  const info = await threadInfo(ctx, t);
  return !!info && info.userId === userId;
}

/** The contact behind a watch link (alert) or a follow link (trip), and their thread. */
export async function threadFromLink(
  ctx: Ctx,
  kind: "watch" | "follow",
  token: string,
): Promise<{ thread: Thread; senderId: string } | null> {
  const id = ctx.keys.verifyLink(kind, token);
  if (!id) return null;
  const sql =
    kind === "watch"
      ? "SELECT alert_id AS thread_id FROM alert_contacts WHERE id = $1"
      : "SELECT trip_id AS thread_id FROM trip_followers WHERE id = $1";
  const r = await ctx.db.query<{ thread_id: string }>(sql, [id]);
  const threadId = r.rows[0]?.thread_id;
  if (!threadId) return null;
  return { thread: { kind: kind === "watch" ? "alert" : "trip", id: threadId }, senderId: id };
}

export async function listMessages(ctx: Ctx, t: Thread, viewer: Viewer): Promise<ChatView> {
  const info = await threadInfo(ctx, t);
  if (!info) throw notFound();
  // During a duress alert her phone shows nothing, and neither does the thread.
  if (info.hidden) return { messages: [], open: false };
  const r = await ctx.db.query<{ id: string; sender_id: string | null; sender_name: string; body: string; created_at: string }>(
    `SELECT * FROM (
       SELECT id::text, sender_id, sender_name, body, created_at FROM messages
       WHERE ${t.kind === "alert" ? "alert_id" : "trip_id"} = $1 ORDER BY id DESC LIMIT $2
     ) m ORDER BY id::bigint`,
    [t.id, MAX_PER_THREAD],
  );
  const messages: ChatMessage[] = r.rows.map((m) => ({
    id: m.id,
    her: m.sender_id === null,
    mine: viewer.her ? m.sender_id === null : m.sender_id === viewer.senderId,
    name: m.sender_name,
    body: m.body,
    at: new Date(m.created_at).toISOString(),
  }));
  return { messages, open: info.open };
}

export async function sendMessage(ctx: Ctx, t: Thread, viewer: Viewer, body: string): Promise<void> {
  const info = await threadInfo(ctx, t);
  if (!info) throw notFound();
  if (!info.open) throw conflict("chat_closed");
  const col = t.kind === "alert" ? "alert_id" : "trip_id";
  const count = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE ${col} = $1`, [t.id]);
  if (count.rows[0]!.n >= MAX_PER_THREAD) throw conflict("chat_full");

  let name = info.ownerName;
  if (!viewer.her) {
    const sql =
      t.kind === "alert"
        ? "SELECT contact_name FROM alert_contacts WHERE id = $1"
        : "SELECT contact_name FROM trip_followers WHERE id = $1";
    name = (await ctx.db.query<{ contact_name: string }>(sql, [viewer.senderId])).rows[0]?.contact_name ?? "";
  }
  await ctx.db.query(`INSERT INTO messages(${col}, sender_id, sender_name, body) VALUES ($1, $2, $3, $4)`, [
    t.id,
    viewer.her ? null : viewer.senderId,
    sealName(name),
    sealName(body),
  ]);
  await publish(ctx.db, { alertId: t.id, userId: info.userId, kind: "message" });
  // Tell the others; a failed notification never fails the message (it is already saved).
  await notify(ctx, t, info, viewer, name, body).catch((e) => ctx.log(`messages: notify failed: ${String(e)}`));
}

async function notify(ctx: Ctx, t: Thread, info: ThreadInfo, viewer: Viewer, name: string, body: string): Promise<void> {
  const text = body.length > 140 ? `${body.slice(0, 139)}…` : body;
  if (!viewer.her) {
    await ctx.push.toUser(info.userId, { title: name, body: text, url: "/", tag: `msg-${t.id}` });
    return;
  }
  const first = info.ownerName.split(" ")[0] ?? info.ownerName;
  const rows =
    t.kind === "alert"
      ? (
          await ctx.db.query<{ id: string; contact_id: string | null }>(
            "SELECT id, contact_id FROM alert_contacts WHERE alert_id = $1 AND notified_at IS NOT NULL",
            [t.id],
          )
        ).rows
      : (
          await ctx.db.query<{ id: string; contact_id: string | null }>(
            "SELECT id, contact_id FROM trip_followers WHERE trip_id = $1",
            [t.id],
          )
        ).rows;
  for (const r of rows) {
    if (!r.contact_id) continue;
    const url = t.kind === "alert" ? watchUrl(ctx, r.id) : followUrl(ctx, r.id);
    await ctx.push.toContact(r.contact_id, { title: first, body: text, url, tag: `msg-${t.id}` });
  }
}

/** Trip messages go once the trip has ended; alert messages 30 days after the alert ended. */
export async function purgeOldMessages(ctx: Ctx, days = 30): Promise<void> {
  await ctx.db.query("DELETE FROM messages m USING trips t WHERE m.trip_id = t.id AND t.ended_at IS NOT NULL");
  await ctx.db.query(
    `DELETE FROM messages m USING alerts a WHERE m.alert_id = a.id AND a.status = 'resolved'
       AND a.resolved_at < now() - ($1 || ' days')::interval`,
    [String(days)],
  );
}
