import type { LocateView, LocationInput, MyLocate } from "@safemate/shared";
import { LOCATE_ASK_GAP_MIN, LOCATE_SHARE_MIN } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { tx } from "../db/pool.ts";
import { conflict, notFound, tooMany } from "../lib/http.ts";
import { inviteUrl } from "../routes/contacts.ts";
import { publish } from "./realtime.ts";
import { sealName } from "../lib/names.ts";

/**
 * "Where are you?" One of her people asks from their invite page; she gets a notification and a
 * card on Home: share her location with that person for 15 minutes, or "not now".
 * The person only sees whether she is sharing, never that she said no, and can ask once an hour.
 */

interface Row {
  id: string;
  user_id: string;
  contact_id: string;
  contact_name: string;
  asked_at: string;
  answered_at: string | null;
  shared_until: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  located_at: string | null;
}

const ASK_GAP_MS = LOCATE_ASK_GAP_MIN * 60_000;
const sharing = (r: Row) => !!r.shared_until && Date.parse(r.shared_until) > Date.now();

const tell = (ctx: Ctx, userId: string) => publish(ctx.db, { alertId: "", userId, kind: "locate" });

export async function askLocation(ctx: Ctx, contact: { id: string; userId: string; name: string }): Promise<void> {
  await tx(ctx.db, async (c) => {
    // One ask at a time per person, even if they tap twice.
    await c.query("SELECT 1 FROM contacts WHERE id = $1 FOR UPDATE", [contact.id]);
    const last = await c.query(
      "SELECT 1 FROM locate_requests WHERE contact_id = $1 AND asked_at > now() - make_interval(mins => $2)",
      [contact.id, LOCATE_ASK_GAP_MIN],
    );
    if (last.rowCount) throw tooMany("locate_wait");
    await c.query("INSERT INTO locate_requests(user_id, contact_id, contact_name) VALUES ($1, $2, $3)", [
      contact.userId,
      contact.id,
      sealName(contact.name),
    ]);
  });
  await tell(ctx, contact.userId);
  void ctx.push
    .toUser(contact.userId, {
      title: `${contact.name} asks where you are`,
      body: `Open SafeMate to share your location with them for ${LOCATE_SHARE_MIN} minutes, or ignore it. আপনি কোথায় আছেন জানতে চেয়েছে।`,
      url: "/",
      tag: `locate-${contact.id}`,
    })
    .catch(() => {});
}

/** The newest ask from this person, as they may see it. */
export async function getLocateView(ctx: Ctx, contactId: string): Promise<LocateView> {
  const r = (
    await ctx.db.query<Row>("SELECT * FROM locate_requests WHERE contact_id = $1 ORDER BY asked_at DESC LIMIT 1", [contactId])
  ).rows[0];
  if (!r) return { askedAt: null, nextAskAt: null, sharedUntil: null, location: null };
  const on = sharing(r);
  const next = Date.parse(r.asked_at) + ASK_GAP_MS;
  const recent = next > Date.now();
  return {
    askedAt: recent || on ? r.asked_at : null,
    nextAskAt: recent ? new Date(next).toISOString() : null,
    sharedUntil: on ? r.shared_until : null,
    location:
      on && r.lat !== null && r.lng !== null
        ? { lat: r.lat, lng: r.lng, accuracy: r.accuracy, recordedAt: r.located_at ?? r.answered_at! }
        : null,
  };
}

/** Her side: open asks and the people she is sharing with now. */
export async function getMyLocate(ctx: Ctx, userId: string): Promise<MyLocate> {
  const r = await ctx.db.query<Row>(
    `SELECT * FROM locate_requests WHERE user_id = $1
       AND ((answered_at IS NULL AND asked_at > now() - make_interval(mins => $2)) OR shared_until > now())
     ORDER BY asked_at`,
    [userId, LOCATE_ASK_GAP_MIN],
  );
  return {
    requests: r.rows.filter((x) => !x.answered_at).map((x) => ({ id: x.id, contactName: x.contact_name, askedAt: x.asked_at })),
    sharing: r.rows.filter(sharing).map((x) => ({ id: x.id, contactName: x.contact_name, until: x.shared_until! })),
  };
}

const pointOf = (loc?: LocationInput) => {
  if (!loc) return [null, null, null, null] as const;
  const at = loc.recordedAt && Date.parse(loc.recordedAt) <= Date.now() + 60_000 ? loc.recordedAt : new Date().toISOString();
  return [loc.lat, loc.lng, loc.accuracy ?? null, at] as const;
};

export async function answerLocate(ctx: Ctx, userId: string, id: string, share: boolean, loc?: LocationInput): Promise<void> {
  const r = await ctx.db.query<Row & { invite_version: number }>(
    `UPDATE locate_requests l SET answered_at = now(),
       shared_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) END,
       lat = $5, lng = $6, accuracy = $7, located_at = $8
     FROM contacts c
     WHERE l.id = $1 AND l.user_id = $2 AND l.answered_at IS NULL AND l.asked_at > now() - make_interval(mins => $9) AND c.id = l.contact_id
     RETURNING l.*, c.invite_version`,
    [id, userId, share, LOCATE_SHARE_MIN, ...(share ? pointOf(loc) : pointOf()), LOCATE_ASK_GAP_MIN],
  );
  const row = r.rows[0];
  if (!row) throw notFound("locate_not_found");
  await tell(ctx, userId);
  if (!share) return; // "not now": the person is not told
  const owner = (await ctx.db.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId])).rows[0]!.name;
  void ctx.push
    .toContact(row.contact_id, {
      title: `${owner} shared her location`,
      body: `For ${LOCATE_SHARE_MIN} minutes. Tap to see where she is. লোকেশন দেখতে চাপুন।`,
      url: inviteUrl(ctx, row.contact_id, row.invite_version),
      tag: `locate-${row.contact_id}`,
    })
    .catch(() => {});
}

export async function addLocateLocation(ctx: Ctx, userId: string, id: string, loc: LocationInput): Promise<void> {
  const [lat, lng, accuracy, at] = pointOf(loc);
  const r = await ctx.db.query(
    `UPDATE locate_requests SET lat = $3, lng = $4, accuracy = $5, located_at = $6
     WHERE id = $1 AND user_id = $2 AND shared_until > now() AND (located_at IS NULL OR located_at <= $6)`,
    [id, userId, lat, lng, accuracy, at],
  );
  if (r.rowCount === 0) {
    const row = (await ctx.db.query<Row>("SELECT * FROM locate_requests WHERE id = $1 AND user_id = $2", [id, userId])).rows[0];
    if (!row) throw notFound("locate_not_found");
    if (!sharing(row)) throw conflict("locate_ended");
  }
}

/** Stop sharing now, and forget the location. */
export async function stopLocate(ctx: Ctx, userId: string, id: string): Promise<void> {
  await ctx.db.query(
    `UPDATE locate_requests SET shared_until = now(), lat = NULL, lng = NULL, accuracy = NULL, located_at = NULL
     WHERE id = $1 AND user_id = $2 AND shared_until > now()`,
    [id, userId],
  );
  await tell(ctx, userId);
}

/** Cleanup: locations are forgotten once sharing ends; asks are kept a week. */
export async function purgeLocate(ctx: Ctx): Promise<void> {
  await ctx.db.query(
    "UPDATE locate_requests SET lat = NULL, lng = NULL, accuracy = NULL, located_at = NULL WHERE shared_until <= now() AND lat IS NOT NULL",
  );
  await ctx.db.query("DELETE FROM locate_requests WHERE asked_at < now() - interval '7 days'");
}
