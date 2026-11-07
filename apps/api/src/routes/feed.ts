import { FEED_CATEGORIES, FeedCommentInput, FeedPostInput, FeedReactInput, FeedRejectInput, FeedReportInput } from "@safemate/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Ctx } from "../ctx.ts";
import { badRequest, noStore, notFound, parse } from "../lib/http.ts";
import { isAdmin } from "../services/admin.ts";
import { requireUser } from "../services/auth.ts";
import {
  addComment,
  adminFeed,
  createPost,
  deleteComment,
  deletePost,
  getPost,
  listFeed,
  listMine,
  react,
  readPostPhoto,
  report,
  reviewPost,
  setPostPhoto,
  settleHidden,
} from "../services/feed.ts";
import { photoMime } from "../services/photos.ts";

const ListQuery = z.object({ before: z.string().max(80).optional(), category: z.enum(FEED_CATEGORIES).optional() });
const CommentId = z.string().regex(/^\d{1,18}$/);

/** Feed: anonymous stories, for signed-in users only. The image parser comes from the alert routes. */
export async function feedRoutes(app: FastifyInstance, ctx: Ctx) {
  const requireAdmin = async (userId: string) => {
    if (!(await isAdmin(ctx, userId))) throw notFound();
  };
  const postId = (id: string) => {
    if (!z.uuid().safeParse(id).success) throw notFound("post_not_found");
    return id;
  };
  const commentId = (id: string) => {
    if (!CommentId.safeParse(id).success) throw notFound("comment_not_found");
    return id;
  };
  const sendPhoto = (reply: FastifyReply, p: { mime: string; data: Buffer }) => {
    reply.header("cache-control", "private, no-store");
    return reply.type(p.mime).send(p.data);
  };

  app.get("/feed", async (req, reply) => {
    noStore(reply);
    const user = requireUser(req);
    return listFeed(ctx, user.id, parse(ListQuery, req.query));
  });

  app.get("/feed/mine", async (req, reply) => {
    noStore(reply);
    const user = requireUser(req);
    return { posts: await listMine(ctx, user.id) };
  });

  app.post("/feed/posts", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    reply.code(201);
    return { post: await createPost(ctx, user.id, parse(FeedPostInput, req.body)) };
  });

  app.get<{ Params: { id: string } }>("/feed/posts/:id", async (req, reply) => {
    noStore(reply);
    const user = requireUser(req);
    return getPost(ctx, user.id, postId(req.params.id));
  });

  app.post<{ Params: { id: string } }>(
    "/feed/posts/:id/photo",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const mime = photoMime(req.headers["content-type"]);
      if (!mime || !Buffer.isBuffer(req.body)) throw badRequest("photo_type");
      await setPostPhoto(ctx, user.id, postId(req.params.id), { mime, data: req.body });
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string } }>("/feed/posts/:id/photo", async (req, reply) => {
    const user = requireUser(req);
    return sendPhoto(reply, await readPostPhoto(ctx, user.id, postId(req.params.id), await isAdmin(ctx, user.id)));
  });

  app.post<{ Params: { id: string } }>(
    "/feed/posts/:id/react",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const { kind, on } = parse(FeedReactInput, req.body);
      return { post: await react(ctx, user.id, postId(req.params.id), kind, on) };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/feed/posts/:id/comments",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const user = requireUser(req);
      reply.code(201);
      return { comment: await addComment(ctx, user.id, postId(req.params.id), parse(FeedCommentInput, req.body).body) };
    },
  );

  app.post<{ Params: { id: string } }>("/feed/posts/:id/delete", async (req) => {
    const user = requireUser(req);
    await deletePost(ctx, user.id, postId(req.params.id));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/feed/comments/:id/delete", async (req) => {
    const user = requireUser(req);
    await deleteComment(ctx, user.id, commentId(req.params.id));
    return { ok: true };
  });

  app.post("/feed/report", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    await report(ctx, user.id, parse(FeedReportInput, req.body));
    return { ok: true };
  });

  // --- Admin (ADMIN_PHONES); anyone else gets "not found" ---

  app.get("/admin/feed", async (req, reply) => {
    noStore(reply);
    const user = requireUser(req);
    await requireAdmin(user.id);
    return { feed: await adminFeed(ctx, user.id) };
  });

  app.post<{ Params: { id: string } }>("/admin/feed/posts/:id/approve", async (req) => {
    const user = requireUser(req);
    await requireAdmin(user.id);
    await reviewPost(ctx, postId(req.params.id), { approve: true });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/admin/feed/posts/:id/reject", async (req) => {
    const user = requireUser(req);
    await requireAdmin(user.id);
    await reviewPost(ctx, postId(req.params.id), { approve: false, reason: parse(FeedRejectInput, req.body).reason });
    return { ok: true };
  });

  for (const action of ["restore", "remove"] as const) {
    app.post<{ Params: { id: string } }>(`/admin/feed/posts/:id/${action}`, async (req) => {
      const user = requireUser(req);
      await requireAdmin(user.id);
      await settleHidden(ctx, { postId: postId(req.params.id) }, action);
      return { ok: true };
    });
    app.post<{ Params: { id: string } }>(`/admin/feed/comments/:id/${action}`, async (req) => {
      const user = requireUser(req);
      await requireAdmin(user.id);
      await settleHidden(ctx, { commentId: commentId(req.params.id) }, action);
      return { ok: true };
    });
  }
}
