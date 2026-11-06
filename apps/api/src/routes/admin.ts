import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { notFound } from "../lib/http.ts";
import { adminStats, isAdmin } from "../services/admin.ts";
import { requireUser } from "../services/auth.ts";

/** The operator's page (ADMIN_PHONES). Anyone else gets "not found", as if it didn't exist. */
export async function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const requireAdmin = async (userId: string) => {
    if (!(await isAdmin(ctx, userId))) throw notFound();
  };

  app.get("/admin/stats", async (req, reply) => {
    const user = requireUser(req);
    await requireAdmin(user.id);
    reply.header("Cache-Control", "no-store");
    return { stats: await adminStats(ctx) };
  });
}
