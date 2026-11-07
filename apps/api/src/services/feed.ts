import type {
  AdminFeed,
  FeedComment,
  FeedPage,
  FeedPost,
  FeedPostStatus,
  FeedReaction,
  FeedRejectReason,
  FeedCategory,
  FeedWhen,
} from "@safemate/shared";
import { FEED_HIDE_AFTER_REPORTS, hasPhoneNumber } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { tx } from "../db/pool.ts";
import { badRequest, conflict, notFound } from "../lib/http.ts";
import { sealName } from "../lib/names.ts";
import { adminIndexes } from "./admin.ts";
import { PHOTO_MAX_BYTES } from "./photos.ts";

/**
 * Feed: anonymous stories of harassment (D56). A post is seen only by its writer until an admin
 * publishes it. Comments appear at once. Three reports from different people hide a post or a
 * comment until an admin restores or removes it. Nobody is ever shown who wrote what, not even
 * the admin; text is sealed like names and the photo like alert photos.
 */

export const feedPhotoAad = (postId: string) => `feed:${postId}`;
const PAGE = 20;
/** at most this many posts waiting for review per person, and this many per day */
const MAX_PENDING = 3;
const MAX_PER_DAY = 5;
const MAX_COMMENTS_PER_HOUR = 20;

interface PostRow {
  id: string;
  author_id: string;
  category: FeedCategory;
  body: string;
  area: string | null;
  happened: FeedWhen;
  has_photo: boolean;
  status: FeedPostStatus;
  reject_reason: FeedRejectReason | null;
  report_count: number;
  created_at: string;
  published_at: string | null;
  support: number;
  metoo: number;
  brave: number;
  comments: number;
  mine: FeedReaction[] | null;
}

const iso = (t: string | Date) => new Date(t).toISOString();

/** $1 is the person looking (their own reactions). */
const POST_SELECT = `SELECT p.id, p.author_id, p.category, p.body, p.area, p.happened, p.photo IS NOT NULL AS has_photo,
    p.status, p.reject_reason, p.report_count, p.created_at, p.published_at,
    (SELECT count(*)::int FROM feed_reactions r WHERE r.post_id = p.id AND r.kind = 'support') AS support,
    (SELECT count(*)::int FROM feed_reactions r WHERE r.post_id = p.id AND r.kind = 'metoo') AS metoo,
    (SELECT count(*)::int FROM feed_reactions r WHERE r.post_id = p.id AND r.kind = 'brave') AS brave,
    (SELECT count(*)::int FROM feed_comments c WHERE c.post_id = p.id AND c.status = 'visible') AS comments,
    (SELECT array_agg(r.kind) FROM feed_reactions r WHERE r.post_id = p.id AND r.user_id = $1) AS mine
  FROM feed_posts p`;

function toPost(r: PostRow, viewer: string | null): FeedPost {
  return {
    id: r.id,
    category: r.category,
    body: r.body,
    area: r.area,
    happened: r.happened,
    photo: r.has_photo,
    at: iso(r.published_at ?? r.created_at),
    reactions: { support: r.support, metoo: r.metoo, brave: r.brave },
    mine: r.mine ?? [],
    comments: r.comments,
    own: viewer !== null && r.author_id === viewer,
    status: r.status,
    rejectReason: r.reject_reason,
  };
}

interface CommentRow {
  id: string;
  post_id: string;
  author_id: string;
  post_author: string;
  body: string;
  created_at: string;
  report_count: number;
}
const toComment = (c: CommentRow, viewer: string | null): FeedComment => ({
  id: String(c.id),
  postId: c.post_id,
  body: c.body,
  at: iso(c.created_at),
  own: viewer !== null && c.author_id === viewer,
  byAuthor: c.author_id === c.post_author,
});

function noPersonalInfo(...texts: (string | null | undefined)[]): void {
  if (texts.some((t) => t && hasPhoneNumber(t))) throw badRequest("feed_personal_info");
}

/** The cursor is "<published_at>_<id>" of the last post on the previous page. */
function parseCursor(before: string | undefined): [string, string] | null {
  if (!before) return null;
  const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)_([0-9a-f-]{36})$/.exec(before);
  if (!m) throw badRequest("bad_cursor");
  return [m[1]!, m[2]!];
}

export async function listFeed(ctx: Ctx, userId: string, q: { before?: string; category?: FeedCategory }): Promise<FeedPage> {
  const cursor = parseCursor(q.before);
  const r = await ctx.db.query<PostRow>(
    `${POST_SELECT}
     WHERE p.status = 'published' AND ($2::text IS NULL OR p.category = $2)
       AND ($3::timestamptz IS NULL OR (p.published_at, p.id) < ($3::timestamptz, $4::uuid))
     ORDER BY p.published_at DESC, p.id DESC LIMIT ${PAGE + 1}`,
    [userId, q.category ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null],
  );
  const rows = r.rows.slice(0, PAGE);
  const last = rows[rows.length - 1];
  return {
    posts: rows.map((p) => toPost(p, userId)),
    next: r.rows.length > PAGE && last ? `${iso(last.published_at!)}_${last.id}` : null,
  };
}

export async function listMine(ctx: Ctx, userId: string): Promise<FeedPost[]> {
  const r = await ctx.db.query<PostRow>(`${POST_SELECT} WHERE p.author_id = $1 ORDER BY p.created_at DESC LIMIT 100`, [userId]);
  return r.rows.map((p) => toPost(p, userId));
}

export async function createPost(
  ctx: Ctx,
  userId: string,
  input: { category: FeedCategory; body: string; area?: string; happened: FeedWhen },
): Promise<FeedPost> {
  noPersonalInfo(input.body, input.area);
  const id = await tx(ctx.db, async (c) => {
    await c.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const n = (
      await c.query<{ pending: number; day: number }>(
        `SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
                count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS day
         FROM feed_posts WHERE author_id = $1`,
        [userId],
      )
    ).rows[0]!;
    if (n.pending >= MAX_PENDING) throw conflict("feed_too_many_pending");
    if (n.day >= MAX_PER_DAY) throw conflict("feed_daily_limit");
    return (
      await c.query<{ id: string }>(
        "INSERT INTO feed_posts(author_id, category, body, area, happened) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [userId, input.category, sealName(input.body), sealName(input.area || null), input.happened],
      )
    ).rows[0]!.id;
  });
  await tellAdmins(ctx).catch((err) => ctx.log(`feed: admin push failed: ${(err as Error).message}`));
  return (await getPostFor(ctx, userId, id))!;
}

/** One photo per post, added while it waits for review (her phone shrinks it and drops its location data). */
export async function setPostPhoto(ctx: Ctx, userId: string, postId: string, p: { mime: string; data: Buffer }): Promise<void> {
  if (p.data.length === 0 || p.data.length > PHOTO_MAX_BYTES) throw badRequest("photo_size");
  const r = await ctx.db.query(
    "UPDATE feed_posts SET photo = $3, photo_mime = $4 WHERE id = $1 AND author_id = $2 AND status = 'pending'",
    [postId, userId, ctx.keys.sealBytes(p.data, feedPhotoAad(postId)), p.mime],
  );
  if (r.rowCount === 0) throw notFound("post_not_found");
}

/** Published posts for everyone; her own posts for her; anything for an admin. */
export async function readPostPhoto(
  ctx: Ctx,
  userId: string,
  postId: string,
  admin: boolean,
): Promise<{ mime: string; data: Buffer }> {
  const r = (
    await ctx.db.query<{ author_id: string; status: string; photo: Buffer | null; photo_mime: string | null }>(
      "SELECT author_id, status, photo, photo_mime FROM feed_posts WHERE id = $1",
      [postId],
    )
  ).rows[0];
  if (!r || !r.photo || !r.photo_mime || !(r.status === "published" || r.author_id === userId || admin)) {
    throw notFound("photo_not_found");
  }
  return { mime: r.photo_mime, data: ctx.keys.openBytes(r.photo, feedPhotoAad(postId)) };
}

async function getPostFor(ctx: Ctx, userId: string, postId: string): Promise<FeedPost | null> {
  const r = (await ctx.db.query<PostRow>(`${POST_SELECT} WHERE p.id = $2`, [userId, postId])).rows[0];
  if (!r || !(r.status === "published" || r.author_id === userId)) return null;
  return toPost(r, userId);
}

const COMMENT_SELECT = `SELECT c.id, c.post_id, c.author_id, p.author_id AS post_author, c.body, c.created_at, c.report_count
  FROM feed_comments c JOIN feed_posts p ON p.id = c.post_id`;

export async function getPost(ctx: Ctx, userId: string, postId: string): Promise<{ post: FeedPost; comments: FeedComment[] }> {
  const post = await getPostFor(ctx, userId, postId);
  if (!post) throw notFound("post_not_found");
  const r = await ctx.db.query<CommentRow>(`${COMMENT_SELECT} WHERE c.post_id = $1 AND c.status = 'visible' ORDER BY c.id LIMIT 300`, [
    postId,
  ]);
  return { post, comments: r.rows.map((c) => toComment(c, userId)) };
}

async function publishedPost(ctx: Ctx, postId: string): Promise<void> {
  const r = await ctx.db.query("SELECT 1 FROM feed_posts WHERE id = $1 AND status = 'published'", [postId]);
  if (r.rowCount === 0) throw notFound("post_not_found");
}

export async function react(ctx: Ctx, userId: string, postId: string, kind: FeedReaction, on: boolean): Promise<FeedPost> {
  await publishedPost(ctx, postId);
  if (on) {
    await ctx.db.query("INSERT INTO feed_reactions(post_id, user_id, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [
      postId,
      userId,
      kind,
    ]);
  } else {
    await ctx.db.query("DELETE FROM feed_reactions WHERE post_id = $1 AND user_id = $2 AND kind = $3", [postId, userId, kind]);
  }
  return (await getPostFor(ctx, userId, postId))!;
}

export async function addComment(ctx: Ctx, userId: string, postId: string, body: string): Promise<FeedComment> {
  noPersonalInfo(body);
  await publishedPost(ctx, postId);
  const recent = (
    await ctx.db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM feed_comments WHERE author_id = $1 AND created_at > now() - interval '1 hour'",
      [userId],
    )
  ).rows[0]!.n;
  if (recent >= MAX_COMMENTS_PER_HOUR) throw conflict("feed_slow_down");
  const id = (
    await ctx.db.query<{ id: string }>("INSERT INTO feed_comments(post_id, author_id, body) VALUES ($1, $2, $3) RETURNING id", [
      postId,
      userId,
      sealName(body),
    ])
  ).rows[0]!.id;
  const c = (await ctx.db.query<CommentRow>(`${COMMENT_SELECT} WHERE c.id = $1`, [id])).rows[0]!;
  return toComment(c, userId);
}

/** Three reports from different people hide it until an admin looks. Her own can't be reported by her. */
export async function report(ctx: Ctx, userId: string, target: { postId: string } | { commentId: string }): Promise<void> {
  await tx(ctx.db, async (c) => {
    const isPost = "postId" in target;
    const table = isPost ? "feed_posts" : "feed_comments";
    const id = isPost ? target.postId : target.commentId;
    const row = (
      await c.query<{ author_id: string; status: string }>(`SELECT author_id, status FROM ${table} WHERE id = $1 FOR UPDATE`, [id])
    ).rows[0];
    const shown = isPost ? "published" : "visible";
    if (!row || row.status !== shown) throw notFound(isPost ? "post_not_found" : "comment_not_found");
    if (row.author_id === userId) return;
    const added = await c.query(
      `INSERT INTO feed_reports(user_id, ${isPost ? "post_id" : "comment_id"}) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, id],
    );
    if (!added.rowCount) return;
    await c.query(
      `UPDATE ${table} SET report_count = report_count + 1,
         status = CASE WHEN report_count + 1 >= $2 THEN 'hidden' ELSE status END WHERE id = $1`,
      [id, FEED_HIDE_AFTER_REPORTS],
    );
  });
}

export async function deletePost(ctx: Ctx, userId: string, postId: string): Promise<void> {
  const r = await ctx.db.query("DELETE FROM feed_posts WHERE id = $1 AND author_id = $2", [postId, userId]);
  if (r.rowCount === 0) throw notFound("post_not_found");
}

export async function deleteComment(ctx: Ctx, userId: string, commentId: string): Promise<void> {
  const r = await ctx.db.query("DELETE FROM feed_comments WHERE id = $1 AND author_id = $2", [commentId, userId]);
  if (r.rowCount === 0) throw notFound("comment_not_found");
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

/** Admins' phones get one quiet notification that something waits (it replaces the last one). */
async function tellAdmins(ctx: Ctx): Promise<void> {
  const idx = adminIndexes(ctx);
  if (!idx.length) return;
  const admins = (await ctx.db.query<{ id: string }>("SELECT id FROM users WHERE phone_idx = ANY($1::bytea[])", [idx])).rows;
  const n = (await ctx.db.query<{ n: number }>("SELECT count(*)::int AS n FROM feed_posts WHERE status = 'pending'")).rows[0]!.n;
  for (const a of admins) {
    await ctx.push
      .toUser(a.id, { title: "SafeMate", body: `${n} post(s) to review`, url: "/admin/feed", tag: "feed-review" })
      .catch(() => 0);
  }
}

export async function adminFeed(ctx: Ctx, adminId: string): Promise<AdminFeed> {
  const pending = await ctx.db.query<PostRow>(`${POST_SELECT} WHERE p.status = 'pending' ORDER BY p.created_at LIMIT 50`, [adminId]);
  const hidden = await ctx.db.query<PostRow>(`${POST_SELECT} WHERE p.status = 'hidden' ORDER BY p.created_at LIMIT 50`, [adminId]);
  const comments = await ctx.db.query<CommentRow>(`${COMMENT_SELECT} WHERE c.status = 'hidden' ORDER BY c.id LIMIT 100`);
  // The admin is never told who wrote anything: `own` would say so for the admin's own posts only.
  const anon = (p: PostRow) => ({ ...toPost(p, null), reports: p.report_count });
  return {
    pending: pending.rows.map((p) => toPost(p, null)),
    hiddenPosts: hidden.rows.map(anon),
    hiddenComments: comments.rows.map((c) => ({ ...toComment(c, null), reports: c.report_count })),
  };
}

/** A neutral notification: someone looking at her phone should not learn what she wrote about. */
async function tellAuthor(ctx: Ctx, postId: string): Promise<void> {
  const u = (
    await ctx.db.query<{ author_id: string; language: string }>(
      "SELECT p.author_id, u.language FROM feed_posts p JOIN users u ON u.id = p.author_id WHERE p.id = $1",
      [postId],
    )
  ).rows[0];
  if (!u) return;
  await ctx.push
    .toUser(u.author_id, {
      title: "SafeMate",
      body:
        u.language === "bn"
          ? "আপনার লেখাটা দেখা হয়েছে। দেখতে SafeMate খুলুন।"
          : "Your post has been reviewed. Open SafeMate to see it.",
      url: "/feed/mine",
      tag: `feed-${postId}`,
    })
    .catch(() => 0);
}

export async function reviewPost(
  ctx: Ctx,
  postId: string,
  decision: { approve: true } | { approve: false; reason: FeedRejectReason },
): Promise<void> {
  const r = decision.approve
    ? await ctx.db.query(
        "UPDATE feed_posts SET status = 'published', reviewed_at = now(), published_at = now() WHERE id = $1 AND status = 'pending'",
        [postId],
      )
    : await ctx.db.query(
        "UPDATE feed_posts SET status = 'rejected', reject_reason = $2, reviewed_at = now() WHERE id = $1 AND status = 'pending'",
        [postId, decision.reason],
      );
  if (r.rowCount === 0) throw notFound("post_not_found");
  await tellAuthor(ctx, postId);
}

/** A hidden post or comment: show it again (reports cleared) or delete it for good. */
export async function settleHidden(
  ctx: Ctx,
  target: { postId: string } | { commentId: string },
  action: "restore" | "remove",
): Promise<void> {
  const isPost = "postId" in target;
  const table = isPost ? "feed_posts" : "feed_comments";
  const id = isPost ? target.postId : target.commentId;
  await tx(ctx.db, async (c) => {
    const r =
      action === "remove"
        ? await c.query(`DELETE FROM ${table} WHERE id = $1 AND status = 'hidden'`, [id])
        : await c.query(`UPDATE ${table} SET status = $2, report_count = 0 WHERE id = $1 AND status = 'hidden'`, [
            id,
            isPost ? "published" : "visible",
          ]);
    if (r.rowCount === 0) throw notFound(isPost ? "post_not_found" : "comment_not_found");
    if (action === "restore") await c.query(`DELETE FROM feed_reports WHERE ${isPost ? "post_id" : "comment_id"} = $1`, [id]);
  });
}
