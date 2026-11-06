import { ClientErrorInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { notFound, parse } from "../lib/http.ts";
import { adminStats, isAdmin } from "../services/admin.ts";
import { requireUser } from "../services/auth.ts";
import { recordClientError } from "../services/clientErrors.ts";

/** The operator's page (ADMIN_PHONES). Anyone else gets "not found", as if it didn't exist. */
export async function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const requireAdmin = async (userId: string) => {
    if (!(await isAdmin(ctx, userId))) throw notFound();
  };

  /** From any page, signed in or not (contacts' pages too). No answer worth reading. */
  app.post("/client-errors", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    await recordClientError(ctx, parse(ClientErrorInput, req.body), req.headers["user-agent"]);
    reply.code(204);
  });

  app.get("/admin/stats", async (req, reply) => {
    const user = requireUser(req);
    await requireAdmin(user.id);
    reply.header("Cache-Control", "no-store");
    return { stats: await adminStats(ctx) };
  });
}
