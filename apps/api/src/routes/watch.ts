import { AckInput, PhoneCheckInput, PushSubscriptionInput, TripLocationInput, type InviteView } from "@safemate/shared";
import { formatBdPhone } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { Keys } from "../lib/crypto.ts";
import { noStore, notFound, parse } from "../lib/http.ts";
import {
  acknowledge,
  addHelperLocation,
  getAlertRow,
  getWatchView,
  lastLocation,
  markOpened,
  resolveWatchToken,
} from "../services/alerts.ts";
import { readClip } from "../services/audio.ts";
import { askLocation, getLocateView } from "../services/locate.ts";
import { readPhoto } from "../services/photos.ts";

/**
 * Routes used by trusted contacts. They have no account: access is through signed links.
 *   /api/watch/:token   one alert, one contact (link sent by push or by the device's SMS)
 *   /api/invite/:token  standing invitation, used to turn on notifications
 */
export async function watchRoutes(app: FastifyInstance, ctx: Ctx) {
  const watch = async (token: string) => {
    const w = await resolveWatchToken(ctx, token);
    if (!w) throw notFound("link_invalid_or_expired");
    return w;
  };

  app.get<{ Params: { token: string } }>("/watch/:token", async (req, reply) => {
    noStore(reply);
    const w = await watch(req.params.token);
    await markOpened(ctx, w.alertContactId);
    return { view: await getWatchView(ctx, w.alertContactId) };
  });

  /**
   * Police stations and hospitals near her last location, while the alert is open.
   * The contact never sends a location: the server uses hers, rounded (see services/nearby.ts).
   */
  app.get<{ Params: { token: string } }>(
    "/watch/:token/nearby",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      noStore(reply);
      const w = await watch(req.params.token);
      const a = await getAlertRow(ctx.db, w.alertId);
      const last = a && a.status !== "resolved" ? lastLocation(a) : null;
      return { places: last ? await ctx.nearby.find(last.lat, last.lng) : [] };
    },
  );

  /** A sound clip from her phone, while the alert is open (like her location). */
  app.get<{ Params: { token: string; clipId: string } }>("/watch/:token/audio/:clipId", async (req, reply) => {
    noStore(reply);
    const w = await watch(req.params.token);
    const a = await getAlertRow(ctx.db, w.alertId);
    if (!a || a.status === "resolved") throw notFound("clip_not_found");
    const c = await readClip(ctx, a.id, req.params.clipId);
    return reply.type(c.mime).send(c.data);
  });

  /** A photo she took, while the alert is open (like her location). */
  app.get<{ Params: { token: string; photoId: string } }>("/watch/:token/photos/:photoId", async (req, reply) => {
    noStore(reply);
    const w = await watch(req.params.token);
    const a = await getAlertRow(ctx.db, w.alertId);
    if (!a || a.status === "resolved") throw notFound("photo_not_found");
    const p = await readPhoto(ctx, a.id, req.params.photoId);
    return reply.type(p.mime).send(p.data);
  });

  app.post<{ Params: { token: string } }>(
    "/watch/:token/ack",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      noStore(reply);
      const w = await watch(req.params.token);
      const { type } = parse(AckInput, req.body);
      await acknowledge(ctx, w.alertContactId, type, "web");
      return { view: await getWatchView(ctx, w.alertContactId) };
    },
  );

  /** A contact who is coming shares where they are (she sees how far away they are). */
  app.post<{ Params: { token: string } }>(
    "/watch/:token/location",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req, reply) => {
      noStore(reply);
      const w = await watch(req.params.token);
      const { location } = parse(TripLocationInput, req.body);
      await addHelperLocation(ctx, w.alertContactId, location);
      return { ok: true };
    },
  );

  // ---- invitations -------------------------------------------------------

  const invite = async (token: string) => {
    const id = Keys.linkId(token);
    if (!id) throw notFound("link_invalid_or_expired");
    const r = await ctx.db.query<{
      id: string;
      user_id: string;
      name: string;
      invite_version: number;
      accepted_at: string | null;
      phone_enc: Buffer;
      phone_check: "ok" | "wrong" | null;
      owner_name: string;
      push_count: number;
    }>(
      `SELECT c.id, c.user_id, c.name, c.invite_version, c.accepted_at, c.phone_enc, c.phone_check, u.name AS owner_name,
              (SELECT count(*)::int FROM push_subscriptions p WHERE p.contact_id = c.id) AS push_count
       FROM contacts c JOIN users u ON u.id = c.user_id WHERE c.id = $1`,
      [id],
    );
    const c = r.rows[0];
    if (!c || !ctx.keys.verifyLink("invite", token, c.invite_version)) throw notFound("link_invalid_or_expired");
    return c;
  };

  const inviteView = (c: Awaited<ReturnType<typeof invite>>): InviteView => ({
    ownerName: c.owner_name,
    contactName: c.name,
    acceptedAt: c.accepted_at,
    pushEnabled: c.push_count > 0,
    phoneHint: phoneHint(ctx.keys.openPhone(c.phone_enc)),
    phoneCheck: c.phone_check,
  });

  /** "Is this your number?" If not, she is told at once: an SMS to a wrong number reaches nobody. */
  app.post<{ Params: { token: string } }>("/invite/:token/phone", async (req, reply) => {
    noStore(reply);
    const c = await invite(req.params.token);
    const { answer } = parse(PhoneCheckInput, req.body);
    await ctx.db.query("UPDATE contacts SET phone_check = $2, phone_checked_at = now() WHERE id = $1", [c.id, answer]);
    if (answer === "wrong" && c.phone_check !== "wrong") {
      void ctx.push
        .toUser(c.user_id, {
          title: `${c.name} says the number you saved is wrong`,
          body: "Fix it in People, or an SMS in an emergency won't reach them. নম্বরটা ভুল, People-এ ঠিক করুন।",
          url: "/people",
          tag: `phone-check-${c.id}`,
        })
        .catch(() => {});
    }
    return { invite: inviteView(await invite(req.params.token)) };
  });

  app.get<{ Params: { token: string } }>("/invite/:token", async (req, reply) => {
    noStore(reply);
    return { invite: inviteView(await invite(req.params.token)), pushPublicKey: ctx.push.publicKey };
  });

  app.post<{ Params: { token: string } }>("/invite/:token/accept", async (req, reply) => {
    noStore(reply);
    const c = await invite(req.params.token);
    await ctx.db.query("UPDATE contacts SET accepted_at = COALESCE(accepted_at, now()) WHERE id = $1", [c.id]);
    return { invite: inviteView(await invite(req.params.token)) };
  });

  app.post<{ Params: { token: string } }>("/invite/:token/push", async (req, reply) => {
    noStore(reply);
    const c = await invite(req.params.token);
    const sub = parse(PushSubscriptionInput, req.body);
    await ctx.db.query(
      `INSERT INTO push_subscriptions(contact_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET contact_id = $1, user_id = NULL, p256dh = $3, auth = $4`,
      [c.id, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
    );
    await ctx.db.query("UPDATE contacts SET accepted_at = COALESCE(accepted_at, now()) WHERE id = $1", [c.id]);
    return { invite: inviteView(await invite(req.params.token)) };
  });

  /** "Where are you?": what this person asked, and her location while she shares it. */
  app.get<{ Params: { token: string } }>("/invite/:token/locate", async (req, reply) => {
    noStore(reply);
    const c = await invite(req.params.token);
    return { locate: await getLocateView(ctx, c.id) };
  });

  app.post<{ Params: { token: string } }>(
    "/invite/:token/locate",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req, reply) => {
      noStore(reply);
      const c = await invite(req.params.token);
      await askLocation(ctx, { id: c.id, userId: c.user_id, name: c.name });
      return { locate: await getLocateView(ctx, c.id) };
    },
  );

  /** Contact turns notifications off (on this phone, or everywhere). */
  app.post<{ Params: { token: string } }>("/invite/:token/push/remove", async (req, reply) => {
    noStore(reply);
    const c = await invite(req.params.token);
    const body = (req.body ?? {}) as { endpoint?: unknown };
    if (typeof body.endpoint === "string") {
      await ctx.db.query("DELETE FROM push_subscriptions WHERE contact_id = $1 AND endpoint = $2", [c.id, body.endpoint]);
    } else {
      await ctx.db.query("DELETE FROM push_subscriptions WHERE contact_id = $1", [c.id]);
    }
    return { invite: inviteView(await invite(req.params.token)) };
  });
}

/** "01711-•••678": enough for them to recognise it, not enough to read it off a shared screen. */
export function phoneHint(e164: string): string {
  const f = formatBdPhone(e164); // 01711-555678
  return f.length > 9 ? `${f.slice(0, 6)}•••${f.slice(-3)}` : f;
}
