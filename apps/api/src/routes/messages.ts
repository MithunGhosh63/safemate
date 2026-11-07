import { MessageInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { noStore, notFound, parse } from "../lib/http.ts";
import { requireUser } from "../services/auth.ts";
import { listMessages, ownThread, sendMessage, threadFromLink, type Thread } from "../services/messages.ts";

const SEND_LIMIT = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

/** Messages during an alert or a safe trip: her side (logged in) and her people's side (their link). */
export async function messageRoutes(app: FastifyInstance, ctx: Ctx) {
  for (const kind of ["alert", "trip"] as const) {
    const base = kind === "alert" ? "/alerts/:id/messages" : "/trips/:id/messages";
    const own = async (userId: string, id: string): Promise<Thread> => {
      const t: Thread = { kind, id };
      if (!(await ownThread(ctx, userId, t))) throw notFound();
      return t;
    };
    app.get<{ Params: { id: string } }>(base, async (req, reply) => {
      noStore(reply);
      const user = requireUser(req);
      return listMessages(ctx, await own(user.id, req.params.id), { her: true });
    });
    app.post<{ Params: { id: string } }>(base, SEND_LIMIT, async (req) => {
      const user = requireUser(req);
      const { body } = parse(MessageInput, req.body);
      await sendMessage(ctx, await own(user.id, req.params.id), { her: true }, body);
      return { ok: true };
    });
  }

  for (const kind of ["watch", "follow"] as const) {
    const base = `/${kind}/:token/messages`;
    const fromLink = async (token: string) => {
      const r = await threadFromLink(ctx, kind, token);
      if (!r) throw notFound("link_invalid_or_expired");
      return r;
    };
    app.get<{ Params: { token: string } }>(base, async (req, reply) => {
      noStore(reply);
      const { thread, senderId } = await fromLink(req.params.token);
      return listMessages(ctx, thread, { her: false, senderId });
    });
    app.post<{ Params: { token: string } }>(base, SEND_LIMIT, async (req) => {
      const { body } = parse(MessageInput, req.body);
      const { thread, senderId } = await fromLink(req.params.token);
      await sendMessage(ctx, thread, { her: false, senderId }, body);
      return { ok: true };
    });
  }
}
