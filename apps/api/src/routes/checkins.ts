import { CheckinAnswerInput, CheckinSettingsInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../ctx.ts";
import { noStore, notFound, parse } from "../lib/http.ts";
import { requireUser } from "../services/auth.ts";
import { answerCheckin, answerFromNotification, getCheckinToday, saveCheckinSettings } from "../services/checkins.ts";

const ButtonAnswer = z.object({ answer: z.enum(["home", "later"]) });

/** Daily check-in: her settings, today's question, and her answers. */
export async function checkinRoutes(app: FastifyInstance, ctx: Ctx) {
  app.put("/me/checkin", async (req) => {
    const user = requireUser(req);
    await saveCheckinSettings(ctx, user.id, parse(CheckinSettingsInput, req.body));
    return { today: await getCheckinToday(ctx, user.id) };
  });

  app.get("/checkins/today", async (req, reply) => {
    noStore(reply);
    const user = requireUser(req);
    return { today: await getCheckinToday(ctx, user.id) };
  });

  app.post("/checkins/today", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const { answer } = parse(CheckinAnswerInput, req.body);
    return { today: await answerCheckin(ctx, user.id, answer) };
  });

  /** A button on the notification (the service worker sends it; no login needed, the link is signed). */
  app.post<{ Params: { token: string } }>(
    "/checkin/:token",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      noStore(reply);
      const { answer } = parse(ButtonAnswer, req.body);
      if (!(await answerFromNotification(ctx, req.params.token, answer))) throw notFound("link_invalid_or_expired");
      return { ok: true };
    },
  );
}
