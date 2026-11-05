import { LocateShareInput, TripLocationInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { parse } from "../lib/http.ts";
import { requireUser } from "../services/auth.ts";
import { addLocateLocation, answerLocate, getMyLocate, stopLocate } from "../services/locate.ts";

/** Her side of "Where are you?" (the asking side is on the invite page, in watch.ts). */
export async function locateRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/locate", async (req) => getMyLocate(ctx, requireUser(req).id));

  app.post<{ Params: { id: string } }>("/locate/:id/share", async (req) => {
    const { location } = parse(LocateShareInput, req.body ?? {});
    await answerLocate(ctx, requireUser(req).id, req.params.id, true, location);
    return getMyLocate(ctx, requireUser(req).id);
  });

  app.post<{ Params: { id: string } }>("/locate/:id/decline", async (req) => {
    await answerLocate(ctx, requireUser(req).id, req.params.id, false);
    return getMyLocate(ctx, requireUser(req).id);
  });

  app.post<{ Params: { id: string } }>("/locate/:id/location", async (req) => {
    const { location } = parse(TripLocationInput, req.body);
    await addLocateLocation(ctx, requireUser(req).id, req.params.id, location);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/locate/:id/stop", async (req) => {
    await stopLocate(ctx, requireUser(req).id, req.params.id);
    return getMyLocate(ctx, requireUser(req).id);
  });
}
