import { ShareStartInput, TripEndInput, TripExtendInput, TripLocationInput, TripStartInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { badRequest, noStore, notFound, parse } from "../lib/http.ts";
import { requireUser } from "../services/auth.ts";
import { photoMime } from "../services/photos.ts";
import {
  addTripLocation,
  endTrip,
  extendTrip,
  followTripId,
  getFollowView,
  getOpenTrip,
  readTripPhoto,
  setTripPhoto,
  startTrip,
} from "../services/trips.ts";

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

  /** The number plate photo, while her trip is on (the image parser comes from the alert routes). */
  app.get<{ Params: { token: string } }>("/follow/:token/photo", async (req, reply) => {
    noStore(reply);
    const tripId = await followTripId(ctx, req.params.token);
    if (!tripId) throw notFound("photo_not_found");
    const p = await readTripPhoto(ctx, tripId);
    return reply.type(p.mime).send(p.data);
  });

  app.get<{ Params: { id: string } }>("/trips/:id/photo", async (req, reply) => {
    const user = requireUser(req);
    const p = await readTripPhoto(ctx, req.params.id, user.id);
    reply.header("cache-control", "private, no-store");
    return reply.type(p.mime).send(p.data);
  });

  /** A photo of the vehicle's number plate (already shrunk by her phone). Body: the image. */
  app.post<{ Params: { id: string } }>(
    "/trips/:id/photo",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const mime = photoMime(req.headers["content-type"]);
      if (!mime || !Buffer.isBuffer(req.body)) throw badRequest("photo_type");
      await setTripPhoto(ctx, user.id, req.params.id, { mime, data: req.body });
      return { ok: true };
    },
  );

  app.post("/trips", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    const input = parse(TripStartInput, req.body);
    reply.code(201);
    return { trip: await startTrip(ctx, user.id, input) };
  });

  /** Share her live location with chosen people for a while. Nobody is alerted at the end. */
  app.post("/trips/share", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    const input = parse(ShareStartInput, req.body);
    reply.code(201);
    return { trip: await startTrip(ctx, user.id, { ...input, kind: "share" }) };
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
