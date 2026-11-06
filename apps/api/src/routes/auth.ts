import { ChangePasswordInput, LoginInput, RecoverInput, RegisterInput, ResetConfirmInput, ResetRequestInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { HttpError, badRequest, clientIp, conflict, parse, tooMany, unauthorized } from "../lib/http.ts";
import { burnPasswordTime, hashPassword, verifyPassword } from "../lib/password.ts";
import {
  clearFailures,
  createSession,
  destroySession,
  getMe,
  isLockedOut,
  recordFailure,
  requireUser,
  securityEvent,
  normalizeRecoveryCode,
} from "../services/auth.ts";
import { checkCode, issueCode } from "../services/codes.ts";
import { notifyNewLogin } from "../services/sessions.ts";
import { sealName } from "../lib/names.ts";

const strict = { rateLimit: { max: 10, timeWindow: "1 minute" } };

export async function authRoutes(app: FastifyInstance, ctx: Ctx) {
  app.post("/auth/register", { config: strict }, async (req, reply) => {
    const input = parse(RegisterInput, req.body);
    const hash = await hashPassword(input.password);
    const phone = ctx.keys.sealPhone(input.phone);
    let userId: string;
    try {
      const r = await ctx.db.query<{ id: string }>(
        "INSERT INTO users(name, phone_enc, phone_idx, password_hash, language) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [sealName(input.name), phone.enc, phone.idx, hash, input.language],
      );
      userId = r.rows[0]!.id;
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw conflict("phone_taken");
      throw err;
    }
    await securityEvent(ctx.db, userId, "register", clientIp(req));
    await createSession(ctx, req, reply, userId);
    reply.code(201);
    return { me: await getMe(ctx, userId) };
  });

  app.post("/auth/login", { config: strict }, async (req, reply) => {
    const input = parse(LoginInput, req.body);
    const phoneIdx = ctx.keys.phoneIdx(input.phone);
    if (await isLockedOut(ctx.db, phoneIdx)) throw tooMany("too_many_attempts");
    const r = await ctx.db.query<{ id: string; password_hash: string }>("SELECT id, password_hash FROM users WHERE phone_idx = $1", [
      phoneIdx,
    ]);
    const u = r.rows[0];
    const ok = u ? await verifyPassword(u.password_hash, input.password) : (await burnPasswordTime(input.password), false);
    if (!u || !ok) {
      await recordFailure(ctx.db, phoneIdx);
      if (u) await securityEvent(ctx.db, u.id, "login_failed", clientIp(req));
      // Same answer whether the phone exists or not.
      throw unauthorized("wrong_phone_or_password");
    }
    await clearFailures(ctx.db, phoneIdx);
    await securityEvent(ctx.db, u.id, "login", clientIp(req));
    await createSession(ctx, req, reply, u.id);
    notifyNewLogin(ctx, u.id, req.headers["user-agent"]);
    return { me: await getMe(ctx, u.id) };
  });

  app.post("/auth/logout", async (req, reply) => {
    await destroySession(ctx, req, reply);
    return { ok: true };
  });

  app.post("/auth/password", { config: strict }, async (req, reply) => {
    const user = requireUser(req);
    const input = parse(ChangePasswordInput, req.body);
    const r = await ctx.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!(await verifyPassword(r.rows[0]!.password_hash, input.currentPassword))) {
      throw badRequest("wrong_password", { currentPassword: "wrong_password" });
    }
    if (input.currentPassword === input.newPassword) throw new HttpError(400, "same_password");
    await ctx.db.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [
      user.id,
      await hashPassword(input.newPassword),
    ]);
    // Sign out everywhere else.
    await ctx.db.query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [user.id, user.sessionId]);
    await securityEvent(ctx.db, user.id, "password_changed", clientIp(req));
    reply.code(200);
    return { ok: true };
  });

  /**
   * Forgot password, step 1: a code by SMS. The answer is the same whether or not the number
   * has an account, and the SMS goes out in the background so the timing doesn't tell either.
   */
  app.post("/auth/reset/request", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    if (!ctx.sms.enabled) throw new HttpError(503, "sms_unavailable");
    const { phone } = parse(ResetRequestInput, req.body);
    const u = (await ctx.db.query<{ id: string }>("SELECT id FROM users WHERE phone_idx = $1", [ctx.keys.phoneIdx(phone)])).rows[0];
    if (u) {
      void issueCode(ctx, phone, "reset")
        .then((r) => securityEvent(ctx.db, u.id, r.sent ? "reset_code_sent" : `reset_code_${r.reason}`, clientIp(req)))
        .catch((err) => ctx.log(`reset code error: ${(err as Error).message}`));
    }
    return { ok: true };
  });

  /**
   * Forgot password without SMS: the recovery code she wrote down + a new password. The code works
   * once. Failures count towards the same lockout as passwords, and the answer never says whether
   * the number has an account or a code.
   */
  app.post("/auth/recover", { config: strict }, async (req, reply) => {
    const input = parse(RecoverInput, req.body);
    const phoneIdx = ctx.keys.phoneIdx(input.phone);
    if (await isLockedOut(ctx.db, phoneIdx)) throw tooMany("too_many_attempts");
    const u = (
      await ctx.db.query<{ id: string; recovery_hash: string | null }>("SELECT id, recovery_hash FROM users WHERE phone_idx = $1", [
        phoneIdx,
      ])
    ).rows[0];
    const code = normalizeRecoveryCode(input.code);
    const ok = u?.recovery_hash ? await verifyPassword(u.recovery_hash, code) : (await burnPasswordTime(code), false);
    if (!u || !ok) {
      await recordFailure(ctx.db, phoneIdx);
      if (u) await securityEvent(ctx.db, u.id, "recovery_failed", clientIp(req));
      throw unauthorized("wrong_phone_or_code");
    }
    await ctx.db.query(
      `UPDATE users SET password_hash = $2, recovery_hash = NULL, recovery_created_at = NULL, updated_at = now() WHERE id = $1`,
      [u.id, await hashPassword(input.newPassword)],
    );
    await ctx.db.query("DELETE FROM sessions WHERE user_id = $1", [u.id]);
    await clearFailures(ctx.db, phoneIdx);
    await securityEvent(ctx.db, u.id, "password_recovered", clientIp(req));
    await createSession(ctx, req, reply, u.id);
    notifyNewLogin(ctx, u.id, req.headers["user-agent"]);
    return { me: await getMe(ctx, u.id) };
  });

  /** Forgot password, step 2: the code + a new password. Signs out everywhere, then signs in here. */
  app.post("/auth/reset/confirm", { config: strict }, async (req, reply) => {
    const input = parse(ResetConfirmInput, req.body);
    const phoneIdx = ctx.keys.phoneIdx(input.phone);
    const ok = await checkCode(ctx, input.phone, "reset", input.code);
    const u = ok ? (await ctx.db.query<{ id: string }>("SELECT id FROM users WHERE phone_idx = $1", [phoneIdx])).rows[0] : undefined;
    if (!u) throw badRequest("wrong_code", { code: "wrong_code" });
    await ctx.db.query(
      `UPDATE users SET password_hash = $2, phone_verified_at = COALESCE(phone_verified_at, now()), updated_at = now()
       WHERE id = $1`,
      [u.id, await hashPassword(input.newPassword)],
    );
    await ctx.db.query("DELETE FROM sessions WHERE user_id = $1", [u.id]);
    await clearFailures(ctx.db, phoneIdx);
    await securityEvent(ctx.db, u.id, "password_reset", clientIp(req));
    await createSession(ctx, req, reply, u.id);
    notifyNewLogin(ctx, u.id, req.headers["user-agent"]);
    return { me: await getMe(ctx, u.id) };
  });
}
