import type { Me } from "@safemate/shared";
import { randomInt } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "../ctx.ts";
import type { Queryable } from "../db/pool.ts";
import { type Keys, randomToken, sha256 } from "../lib/crypto.ts";
import { unauthorized } from "../lib/http.ts";
import { adminIndexes } from "./admin.ts";
import { checkinSettings } from "./checkins.ts";

export const SESSION_COOKIE = "sm_session";
const SESSION_DAYS = 30;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MIN = 15;

export interface SessionUser {
  id: string;
  sessionId: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

interface UserRow {
  id: string;
  name: string;
  phone_enc: Buffer;
  language: "bn" | "en";
  escalate_after_sec: number;
  initial_notify_count: number;
  safe_pin_hash: string | null;
  sms_name: string | null;
  phone_verified_at: string | null;
  record_audio: boolean;
  show_safety_score: boolean;
  arrived_to: string[];
  created_at: string;
  has_push?: boolean;
  last_test_at?: string | null;
  recovery_created_at: string | null;
  is_admin?: boolean;
  checkin_on: boolean;
  checkin_time: string;
  checkin_days: number;
}

export function toMe(u: UserRow, keys: Keys): Me {
  return {
    id: u.id,
    name: u.name,
    phone: keys.openPhone(u.phone_enc),
    language: u.language,
    settings: {
      escalateAfterSec: u.escalate_after_sec,
      initialNotifyCount: u.initial_notify_count,
      recordAudio: u.record_audio,
      showSafetyScore: u.show_safety_score,
      arrivedTo: u.arrived_to ?? [],
    },
    pinSet: u.safe_pin_hash !== null,
    smsName: u.sms_name,
    phoneVerified: u.phone_verified_at !== null,
    pushEnabled: u.has_push ?? false,
    lastTestAt: u.last_test_at ? new Date(u.last_test_at).toISOString() : null,
    recoveryCreatedAt: u.recovery_created_at,
    isAdmin: u.is_admin ?? false,
    checkin: checkinSettings(u),
    createdAt: u.created_at,
  };
}

export async function getMe(ctx: Ctx, userId: string): Promise<Me | null> {
  const r = await ctx.db.query<UserRow>(
    `SELECT u.*,
       EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = u.id) AS has_push,
       (SELECT max(started_at) FROM alerts a WHERE a.user_id = u.id AND a.source IN ('app_test', 'device_test')) AS last_test_at,
       u.phone_idx = ANY($2::bytea[]) AS is_admin
     FROM users u WHERE u.id = $1`,
    [userId, adminIndexes(ctx)],
  );
  return r.rows[0] ? toMe(r.rows[0], ctx.keys) : null;
}

export async function createSession(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, userId: string): Promise<void> {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await ctx.db.query("INSERT INTO sessions(user_id, token_hash, user_agent, ip, expires_at) VALUES ($1, $2, $3, $4, $5)", [
    userId,
    sha256(token),
    (req.headers["user-agent"] ?? "").slice(0, 300),
    req.ip || null,
    expires.toISOString(),
  ]);
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: ctx.config.isProd,
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function destroySession(ctx: Ctx, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (req.user) await ctx.db.query("DELETE FROM sessions WHERE id = $1", [req.user.sessionId]);
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Reads the session cookie (if any) and sets req.user. Never throws. */
export async function loadSession(ctx: Ctx, req: FastifyRequest): Promise<void> {
  req.user = null;
  const token = req.cookies[SESSION_COOKIE];
  if (!token || token.length > 100) return;
  const r = await ctx.db.query<{ id: string; user_id: string; expires_at: string; last_seen_at: string }>(
    "SELECT id, user_id, expires_at, last_seen_at FROM sessions WHERE token_hash = $1",
    [sha256(token)],
  );
  const s = r.rows[0];
  if (!s) return;
  if (Date.parse(s.expires_at) < Date.now()) {
    await ctx.db.query("DELETE FROM sessions WHERE id = $1", [s.id]);
    return;
  }
  req.user = { id: s.user_id, sessionId: s.id };
  // Sliding expiry, written at most every 5 minutes.
  if (Date.now() - Date.parse(s.last_seen_at) > 5 * 60_000) {
    await ctx.db.query(
      `UPDATE sessions SET last_seen_at = now(), expires_at = now() + interval '${SESSION_DAYS} days' WHERE id = $1`,
      [s.id],
    );
  }
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw unauthorized("login_required");
  return req.user;
}

export async function isLockedOut(db: Queryable, phoneIdx: Buffer): Promise<boolean> {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM login_failures WHERE phone_idx = $1 AND failed_at > now() - interval '${FAILURE_WINDOW_MIN} minutes'`,
    [phoneIdx],
  );
  return (r.rows[0]?.n ?? 0) >= MAX_FAILURES;
}

export async function recordFailure(db: Queryable, phoneIdx: Buffer): Promise<void> {
  await db.query("INSERT INTO login_failures(phone_idx) VALUES ($1)", [phoneIdx]);
}

export async function clearFailures(db: Queryable, phoneIdx: Buffer): Promise<void> {
  await db.query("DELETE FROM login_failures WHERE phone_idx = $1", [phoneIdx]);
}

export async function securityEvent(
  db: Queryable,
  userId: string | null,
  type: string,
  ip: string | null,
  data: Record<string, unknown> = {},
): Promise<void> {
  await db.query("INSERT INTO security_events(user_id, type, ip, data) VALUES ($1, $2, $3, $4)", [userId, type, ip, data]);
}

// ---------------------------------------------------------------------------
// Recovery code (forgot password without SMS)
// ---------------------------------------------------------------------------

/** No 0/O, 1/I/L or U, so it can be read back from paper without mistakes. */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

/** 16 characters (about 78 bits), shown as ABCD-EFGH-JKMN-PQRS. */
export function newRecoveryCode(): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return out.match(/.{4}/g)!.join("-");
}

/** What she types: any case, with or without dashes and spaces. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}
