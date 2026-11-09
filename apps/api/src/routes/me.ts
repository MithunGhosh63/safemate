import {
  ArrivedInput,
  PasswordConfirmInput,
  PinSetInput,
  PushSubscriptionInput,
  SettingsInput,
  VerifyConfirmInput,
} from "@safemate/shared";
import { sendArrived } from "../services/arrived.ts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../ctx.ts";
import { HttpError, badRequest, clientIp, noStore, parse, tooMany } from "../lib/http.ts";
import { hashPassword, verifyPassword } from "../lib/password.ts";
import { getMe, newRecoveryCode, normalizeRecoveryCode, requireUser, SESSION_COOKIE, securityEvent } from "../services/auth.ts";
import { checkCode, issueCode } from "../services/codes.ts";
import { listSessions } from "../services/sessions.ts";
import { exportMyData } from "../services/export.ts";
import { sealName } from "../lib/names.ts";

export async function meRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/me", async (req) => {
    const user = requireUser(req);
    return { me: await getMe(ctx, user.id) };
  });

  app.patch("/me", async (req) => {
    const user = requireUser(req);
    const s = parse(SettingsInput, req.body);
    await ctx.db.query(
      `UPDATE users SET
         name = COALESCE($2, name),
         language = COALESCE($3, language),
         escalate_after_sec = COALESCE($4, escalate_after_sec),
         initial_notify_count = COALESCE($5, initial_notify_count),
         sms_name = CASE WHEN $6::text IS NULL THEN sms_name WHEN $6 = '' THEN NULL ELSE $6 END,
         record_audio = COALESCE($7::boolean, record_audio),
         show_safety_score = COALESCE($8::boolean, show_safety_score),
         updated_at = now()
       WHERE id = $1`,
      [
        user.id,
        sealName(s.name),
        s.language ?? null,
        s.escalateAfterSec ?? null,
        s.initialNotifyCount ?? null,
        s.smsName ? sealName(s.smsName) : (s.smsName ?? null), // "" clears it
        s.recordAudio ?? null,
        s.showSafetyScore ?? null,
      ],
    );
    return { me: await getMe(ctx, user.id) };
  });

  /** Delete the account and all data (contacts, devices, alerts, locations). */
  app.delete("/me", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    const { password } = parse(z.object({ password: z.string().min(1).max(128) }), req.body);
    const r = await ctx.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!(await verifyPassword(r.rows[0]!.password_hash, password))) throw badRequest("wrong_password");
    await securityEvent(ctx.db, null, "account_deleted", clientIp(req), {});
    await ctx.db.query("DELETE FROM users WHERE id = $1", [user.id]);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  /** Turn on the alert PIN and the duress PIN (both at once). */
  app.put("/me/pin", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const input = parse(PinSetInput, req.body);
    const r = await ctx.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!(await verifyPassword(r.rows[0]!.password_hash, input.password))) throw badRequest("wrong_password");
    const [safe, duress] = await Promise.all([hashPassword(input.safePin), hashPassword(input.duressPin)]);
    await ctx.db.query("UPDATE users SET safe_pin_hash = $2, duress_pin_hash = $3, updated_at = now() WHERE id = $1", [
      user.id,
      safe,
      duress,
    ]);
    await securityEvent(ctx.db, user.id, "alert_pin_set", clientIp(req), {});
    return { me: await getMe(ctx, user.id) };
  });

  app.delete("/me/pin", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const { password } = parse(PasswordConfirmInput, req.body);
    const r = await ctx.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!(await verifyPassword(r.rows[0]!.password_hash, password))) throw badRequest("wrong_password");
    await ctx.db.query("UPDATE users SET safe_pin_hash = NULL, duress_pin_hash = NULL, updated_at = now() WHERE id = $1", [user.id]);
    await securityEvent(ctx.db, user.id, "alert_pin_removed", clientIp(req), {});
    return { me: await getMe(ctx, user.id) };
  });

  /** Prove the number is hers: a code by SMS... */
  app.post("/me/verify/request", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    if (!ctx.sms.enabled) throw new HttpError(503, "sms_unavailable");
    const u = (
      await ctx.db.query<{ phone_enc: Buffer; phone_verified_at: string | null }>(
        "SELECT phone_enc, phone_verified_at FROM users WHERE id = $1",
        [user.id],
      )
    ).rows[0]!;
    if (u.phone_verified_at) return { sent: false, verified: true };
    const r = await issueCode(ctx, ctx.keys.openPhone(u.phone_enc), "verify");
    if (r.sent) return { sent: true, verified: false };
    if (r.reason === "cooldown") throw new HttpError(429, "code_cooldown", undefined, { retryAfterSec: String(r.retryAfterSec) });
    if (r.reason === "hourly_limit") throw tooMany("too_many_codes");
    throw new HttpError(502, "sms_failed");
  });

  /** ...and type it back. */
  app.post("/me/verify/confirm", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const { code } = parse(VerifyConfirmInput, req.body);
    const u = (await ctx.db.query<{ phone_enc: Buffer }>("SELECT phone_enc FROM users WHERE id = $1", [user.id])).rows[0]!;
    if (!(await checkCode(ctx, ctx.keys.openPhone(u.phone_enc), "verify", code))) {
      throw badRequest("wrong_code", { code: "wrong_code" });
    }
    await ctx.db.query("UPDATE users SET phone_verified_at = now(), updated_at = now() WHERE id = $1", [user.id]);
    await securityEvent(ctx.db, user.id, "phone_verified", clientIp(req), {});
    return { me: await getMe(ctx, user.id) };
  });

  /** Owner's own notifications ("Rima is coming"). */
  app.post("/me/push", async (req) => {
    const user = requireUser(req);
    const sub = parse(PushSubscriptionInput, req.body);
    await ctx.db.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = $1, contact_id = NULL, p256dh = $3, auth = $4`,
      [user.id, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
    );
    return { ok: true };
  });

  app.get("/push/public-key", async () => ({ publicKey: ctx.push.publicKey }));

  /**
   * A new recovery code (the old one stops working). Shown once; only its hash is kept.
   * Needs the password, so someone holding her unlocked phone can't make one for themselves.
   */
  app.post("/me/recovery", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const { password } = parse(PasswordConfirmInput, req.body);
    const r = await ctx.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!(await verifyPassword(r.rows[0]!.password_hash, password)))
      throw badRequest("wrong_password", { password: "wrong_password" });
    const code = newRecoveryCode();
    await ctx.db.query("UPDATE users SET recovery_hash = $2, recovery_created_at = now() WHERE id = $1", [
      user.id,
      await hashPassword(normalizeRecoveryCode(code)),
    ]);
    await securityEvent(ctx.db, user.id, "recovery_code_created", clientIp(req));
    return { code, me: await getMe(ctx, user.id) };
  });

  /** Everything SafeMate keeps about her, as a JSON file. Needs the password (it has her people's numbers). */
  app.post("/me/export", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = requireUser(req);
    const { password } = parse(PasswordConfirmInput, req.body);
    const r = await ctx.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!(await verifyPassword(r.rows[0]!.password_hash, password)))
      throw badRequest("wrong_password", { password: "wrong_password" });
    await securityEvent(ctx.db, user.id, "data_exported", clientIp(req));
    reply.header("Cache-Control", "no-store");
    reply.header("Content-Disposition", `attachment; filename="safemate-my-data-${new Date().toISOString().slice(0, 10)}.json"`);
    return exportMyData(ctx, user.id);
  });

  /** Where she is signed in. She can sign out any other browser, or all of them at once. */
  /**
   * Safe places near her (police, hospitals, pharmacies), for her own map. Her location is
   * rounded to about 1 km before it leaves the server (see services/nearby.ts).
   */
  /** "I've arrived": one tap tells the people she chose (D57). A few times an hour at most. */
  app.post("/me/arrived", { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (req) => {
    const user = requireUser(req);
    const input = parse(ArrivedInput, req.body);
    return sendArrived(ctx, user.id, input.to, input.remember);
  });

  app.get("/nearby", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    noStore(reply);
    requireUser(req);
    const q = parse(z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }), req.query);
    return {
      enabled: ctx.nearby.enabled,
      places: await ctx.nearby.find(q.lat, q.lng, ["police", "hospital", "pharmacy"], 6),
    };
  });

  app.get("/me/sessions", async (req) => {
    const user = requireUser(req);
    return { sessions: await listSessions(ctx.db, user.id, user.sessionId) };
  });

  app.delete<{ Params: { id: string } }>("/me/sessions/:id", async (req) => {
    const user = requireUser(req);
    const id = parse(z.uuid(), req.params.id);
    // This browser signs out with "Log out"; here only the others.
    if (id !== user.sessionId) await ctx.db.query("DELETE FROM sessions WHERE id = $1 AND user_id = $2", [id, user.id]);
    return { sessions: await listSessions(ctx.db, user.id, user.sessionId) };
  });

  app.post("/me/sessions/end-others", async (req) => {
    const user = requireUser(req);
    const r = await ctx.db.query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [user.id, user.sessionId]);
    if (r.rowCount) await securityEvent(ctx.db, user.id, "signed_out_others", clientIp(req), { count: r.rowCount });
    return { sessions: await listSessions(ctx.db, user.id, user.sessionId) };
  });
}
