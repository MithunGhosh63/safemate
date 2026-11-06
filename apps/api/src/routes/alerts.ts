import { AppAlertStartInput, EndSilentInput, LocationBatchInput, ResolveInput, SmsOpenedInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { badRequest, notFound, parse } from "../lib/http.ts";
import {
  addLocations,
  deleteAlertForOwner,
  duressAlert,
  getAlertDetail,
  getAlertRow,
  getSilentAlertId,
  getVisibleOpenAlertId,
  listAlerts,
  markOwnerSms,
  resolveAlert,
  startAlert,
} from "../services/alerts.ts";
import { requireUser } from "../services/auth.ts";
import { AUDIO_MAX_BYTES, addClip, audioMime, readClip } from "../services/audio.ts";
import { checkAlertPin } from "../services/pin.ts";
import { PHOTO_MAX_BYTES, addPhoto, photoMime, readPhoto } from "../services/photos.ts";

export async function alertRoutes(app: FastifyInstance, ctx: Ctx) {
  const ownAlert = async (alertId: string, userId: string) => {
    const a = await getAlertRow(ctx.db, alertId);
    if (!a || a.user_id !== userId) throw notFound("alert_not_found");
    return a;
  };

  // Sound clips arrive as raw audio bodies (see POST /alerts/:id/audio).
  app.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: AUDIO_MAX_BYTES }, (_req, body, done) => done(null, body));
  // Photos too (see POST /alerts/:id/photos).
  app.addContentTypeParser(/^image\//, { parseAs: "buffer", bodyLimit: PHOTO_MAX_BYTES }, (_req, body, done) => done(null, body));

  app.get("/alerts", async (req) => {
    const user = requireUser(req);
    return { alerts: await listAlerts(ctx.db, user.id) };
  });

  app.get("/alerts/active", async (req) => {
    const user = requireUser(req);
    const id = await getVisibleOpenAlertId(ctx.db, user.id);
    return { alert: id ? await getAlertDetail(ctx, id, user.id) : null };
  });

  /**
   * A silent (duress) alert that is still running. Her app asks on start and when it comes back
   * to the screen, so location sharing resumes quietly after a reload or a closed tab (P30).
   */
  app.get("/alerts/silent", async (req) => {
    const user = requireUser(req);
    return { id: await getSilentAlertId(ctx.db, user.id) };
  });

  /**
   * Delete an alert from her history. Needs her alert PIN (or password), so whoever picks up her
   * unlocked phone can't wipe what happened; the duress PIN only hides it (see deleteAlertForOwner).
   */
  app.post<{ Params: { id: string } }>(
    "/alerts/:id/delete",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      const input = parse(EndSilentInput, req.body ?? {});
      const result = await checkAlertPin(ctx, req, user.id, input, { requireSecret: true });
      await deleteAlertForOwner(ctx, user.id, req.params.id, result === "duress" ? "hide" : "real");
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string } }>("/alerts/:id", async (req) => {
    const user = requireUser(req);
    const detail = await getAlertDetail(ctx, req.params.id, user.id);
    if (!detail) throw notFound("alert_not_found");
    return { alert: detail };
  });

  /** SOS from the web app (Emergency Mode). */
  app.post("/alerts", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    const input = parse(AppAlertStartInput, req.body);
    const r = await startAlert(ctx, { userId: user.id, source: input.source, location: input.location, battery: input.battery });
    reply.code(r.created ? 201 : 200);
    return { alert: await getAlertDetail(ctx, r.alert.id, user.id), created: r.created };
  });

  app.post<{ Params: { id: string } }>("/alerts/:id/locations", async (req) => {
    const user = requireUser(req);
    await ownAlert(req.params.id, user.id);
    const body = parse(LocationBatchInput, req.body);
    await addLocations(ctx, req.params.id, body.locations, "browser", body.battery);
    return { ok: true };
  });

  /** A sound clip from her phone (opt-in). Query: seq (0, 1, 2…) and ms (length). Body: the audio. */
  app.post<{ Params: { id: string }; Querystring: { seq?: string; ms?: string } }>(
    "/alerts/:id/audio",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const user = requireUser(req);
      const mime = audioMime(req.headers["content-type"]);
      if (!mime || !Buffer.isBuffer(req.body)) throw badRequest("audio_type");
      const clip = await addClip(ctx, user.id, req.params.id, {
        seq: Number(req.query.seq),
        durationMs: Number(req.query.ms),
        mime,
        data: req.body,
      });
      reply.code(201);
      return { clip };
    },
  );

  /** Play or download one clip (her own alerts only). */
  app.get<{ Params: { id: string; clipId: string }; Querystring: { download?: string } }>(
    "/alerts/:id/audio/:clipId",
    async (req, reply) => {
      const user = requireUser(req);
      const a = await ownAlert(req.params.id, user.id);
      const c = await readClip(ctx, a.id, req.params.clipId);
      reply.header("cache-control", "private, no-store").type(c.mime);
      if (req.query.download) {
        const ext = c.mime === "audio/mp4" ? "m4a" : c.mime === "audio/ogg" ? "ogg" : "webm";
        reply.header(
          "content-disposition",
          `attachment; filename="safemate-${new Date(a.started_at).toISOString().slice(0, 10)}-${c.seq + 1}.${ext}"`,
        );
      }
      return reply.send(c.data);
    },
  );

  /** A photo she took during the alert (already shrunk by her phone). Body: the image. */
  app.post<{ Params: { id: string } }>(
    "/alerts/:id/photos",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const user = requireUser(req);
      const mime = photoMime(req.headers["content-type"]);
      if (!mime || !Buffer.isBuffer(req.body)) throw badRequest("photo_type");
      const photo = await addPhoto(ctx, user.id, req.params.id, { mime, data: req.body });
      reply.code(201);
      return { photo };
    },
  );

  /** See or download one photo (her own alerts only). */
  app.get<{ Params: { id: string; photoId: string }; Querystring: { download?: string } }>(
    "/alerts/:id/photos/:photoId",
    async (req, reply) => {
      const user = requireUser(req);
      const a = await ownAlert(req.params.id, user.id);
      const p = await readPhoto(ctx, a.id, req.params.photoId);
      reply.header("cache-control", "private, no-store").type(p.mime);
      if (req.query.download) {
        const ext = p.mime === "image/png" ? "png" : p.mime === "image/webp" ? "webp" : "jpg";
        reply.header("content-disposition", `attachment; filename="safemate-photo-${p.at.slice(0, 19).replace(/[:T]/g, "-")}.${ext}"`);
      }
      return reply.send(p.data);
    },
  );

  /** She opened her SMS app to text these people (online backup, or after an offline SOS). */
  app.post<{ Params: { id: string } }>("/alerts/:id/sms-opened", async (req) => {
    const user = requireUser(req);
    await ownAlert(req.params.id, user.id);
    const { contactIds } = parse(SmsOpenedInput, req.body);
    await markOwnerSms(ctx, req.params.id, contactIds);
    return { ok: true };
  });

  /**
   * "I'm safe" / "False alarm". With an alert PIN set, the PIN (or password) is required.
   * The duress PIN returns the same "ended" view, while the alert continues for her contacts.
   */
  app.post<{ Params: { id: string } }>(
    "/alerts/:id/resolve",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      await ownAlert(req.params.id, user.id);
      const input = parse(ResolveInput, req.body);
      const result = await checkAlertPin(ctx, req, user.id, input);
      if (result === "duress") {
        await duressAlert(ctx, req.params.id);
        // `silent` lets her app keep sending location quietly. The screen looks the same as a normal end.
        return { alert: await getAlertDetail(ctx, req.params.id, user.id), silent: true };
      }
      // "password": her screen looks the same as with the PIN; only her people are asked to check on her.
      await resolveAlert(ctx, req.params.id, input.reason, "owner_app", { byPassword: result === "password" });
      return { alert: await getAlertDetail(ctx, req.params.id, user.id) };
    },
  );

  /**
   * Later, when she is safe: end an alert that kept running after the duress PIN.
   * The answer is always the same, so someone watching her screen can't learn whether a
   * silent alert was running. With the duress PIN nothing changes and contacts are told again.
   */
  app.post("/alerts/silent/end", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const input = parse(EndSilentInput, req.body);
    const result = await checkAlertPin(ctx, req, user.id, input, { requireSecret: true });
    const id = await getSilentAlertId(ctx.db, user.id);
    if (id) {
      if (result === "duress") await duressAlert(ctx, id);
      else await resolveAlert(ctx, id, "safe", "owner_app", { byPassword: result === "password" });
    }
    return { ok: true };
  });
}
