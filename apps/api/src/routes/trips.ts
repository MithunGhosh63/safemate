import { TripEndInput, TripExtendInput, TripLocationInput, TripStartInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { noStore, notFound, parse } from "../lib/http.ts";
import { requireUser } from "../services/auth.ts";
import { addTripLocation, endTrip, extendTrip, getFollowView, getOpenTrip, startTrip } from "../services/trips.ts";

/** Safe trip: a check-in timer that alerts her people if she does not arrive. */
export async function tripRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/trips/active", async (req) => {
    const user = requireUser(req);
    return { trip: await getOpenTrip(ctx, user.id) };
  });

  /** A follower's page (no account): her trip, live while it is on. */
  app.get<{ Params: { token: string } }>("/follow/:token", async (req, reply) => {
    noStore(reply);
    const view = await getFollowView(ctx, req.params.token);
    if (!view) throw notFound("link_invalid_or_expired");
    return { view };
  });

  app.post("/trips", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    const input = parse(TripStartInput, req.body);
    reply.code(201);
    return { trip: await startTrip(ctx, user.id, input) };
  });

  app.post<{ Params: { id: string } }>(
    "/trips/:id/extend",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const { minutes } = parse(TripExtendInput, req.body);
      return { trip: await extendTrip(ctx, user.id, req.params.id, minutes) };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/trips/:id/location",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const { location } = parse(TripLocationInput, req.body);
      await addTripLocation(ctx, user.id, req.params.id, location);
      return { ok: true };
    },
  );

  /** The duress PIN answers exactly like a normal end; `silent` lets her phone keep sharing quietly. */
  app.post<{ Params: { id: string } }>(
    "/trips/:id/end",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const input = parse(TripEndInput, req.body);
      const { silentAlertId } = await endTrip(ctx, req, user.id, req.params.id, input);
      return silentAlertId ? { ok: true, silent: silentAlertId } : { ok: true };
    },
  );
}
