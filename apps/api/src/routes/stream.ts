import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "../ctx.ts";
import { notFound } from "../lib/http.ts";
import { resolveWatchToken } from "../services/alerts.ts";
import { requireUser } from "../services/auth.ts";
import type { RealtimeEvent } from "../services/realtime.ts";

/**
 * Server-Sent Events. The browser keeps one connection open and gets a small "something changed"
 * message; it then re-reads the data through the normal API (so access rules live in one place).
 */
function openStream(
  req: FastifyRequest,
  reply: FastifyReply,
  subscribe: (send: (ev: RealtimeEvent) => void) => () => void,
) {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // disable proxy buffering (nginx)
  });
  res.write("retry: 3000\n\n");
  const send = (ev: RealtimeEvent) => {
    res.write(`event: update\ndata: ${JSON.stringify({ alertId: ev.alertId, kind: ev.kind })}\n\n`);
  };
  const unsubscribe = subscribe(send);
  const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
  const close = () => {
    clearInterval(ping);
    unsubscribe();
  };
  req.raw.on("close", close);
  res.on("error", close);
}

export async function streamRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/stream", async (req, reply) => {
    const user = requireUser(req);
    openStream(req, reply, (send) => ctx.realtime.subscribe(`user:${user.id}`, send));
  });

  app.get<{ Params: { token: string } }>("/watch/:token/stream", async (req, reply) => {
    const w = await resolveWatchToken(ctx, req.params.token);
    if (!w) throw notFound("link_invalid_or_expired");
    openStream(req, reply, (send) => ctx.realtime.subscribe(`alert:${w.alertId}`, send));
  });
}
