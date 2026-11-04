import { randomInt } from "node:crypto";
import type { Ctx } from "../ctx.ts";
import { tx } from "../db/pool.ts";
import { hmacSha256, safeEqual } from "../lib/crypto.ts";

/**
 * One-time SMS codes (password reset, phone verification).
 * 6 digits, valid 10 minutes, 5 wrong tries, one new code per minute and 5 per hour per number.
 * Only an HMAC of the code and the number's blind index are stored.
 */
export type CodePurpose = "reset" | "verify";

export const CODE_TTL_MIN = 10;
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_COOLDOWN_SEC = 60;
export const CODE_MAX_PER_HOUR = 5;

export type IssueResult =
  | { sent: true }
  | { sent: false; reason: "cooldown"; retryAfterSec: number }
  | { sent: false; reason: "hourly_limit" | "sms_failed" | "sms_off" };

function codeHash(ctx: Ctx, purpose: CodePurpose, phoneIdx: Buffer, code: string): Buffer {
  return hmacSha256(ctx.keys.codeKey, `${purpose}:${phoneIdx.toString("hex")}:${code}`);
}

export function codeText(purpose: CodePurpose, code: string): string {
  return purpose === "reset"
    ? `SafeMate password reset code: ${code}. It expires in ${CODE_TTL_MIN} minutes. Never share it. If you didn't ask for it, ignore this SMS.`
    : `SafeMate code: ${code}. Enter it to confirm this is your number. It expires in ${CODE_TTL_MIN} minutes. Never share it.`;
}

export async function issueCode(ctx: Ctx, phone: string, purpose: CodePurpose): Promise<IssueResult> {
  if (!ctx.sms.enabled) return { sent: false, reason: "sms_off" };
  const idx = ctx.keys.phoneIdx(phone);
  const recent = await ctx.db.query<{ age: number }>(
    `SELECT extract(epoch FROM now() - created_at)::int AS age FROM phone_codes
     WHERE phone_idx = $1 AND purpose = $2 AND created_at > now() - interval '1 hour'
     ORDER BY created_at DESC`,
    [idx, purpose],
  );
  const last = recent.rows[0];
  if (last && last.age < CODE_COOLDOWN_SEC) {
    return { sent: false, reason: "cooldown", retryAfterSec: CODE_COOLDOWN_SEC - last.age };
  }
  if (recent.rows.length >= CODE_MAX_PER_HOUR) return { sent: false, reason: "hourly_limit" };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await tx(ctx.db, async (c) => {
    // A new code replaces any older one.
    await c.query("UPDATE phone_codes SET used_at = now() WHERE phone_idx = $1 AND purpose = $2 AND used_at IS NULL", [idx, purpose]);
    await c.query(
      `INSERT INTO phone_codes(phone_idx, purpose, code_hash, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' minutes')::interval)`,
      [idx, purpose, codeHash(ctx, purpose, idx, code), String(CODE_TTL_MIN)],
    );
  });
  const ok = await ctx.sms.send(phone, codeText(purpose, code), "code");
  return ok ? { sent: true } : { sent: false, reason: "sms_failed" };
}

/** True once for the right code. Every wrong try counts, even though the answer is "no". */
export async function checkCode(ctx: Ctx, phone: string, purpose: CodePurpose, code: string): Promise<boolean> {
  const idx = ctx.keys.phoneIdx(phone);
  return tx(ctx.db, async (c) => {
    const row = (
      await c.query<{ id: string; code_hash: Buffer; attempts: number }>(
        `SELECT id, code_hash, attempts FROM phone_codes
         WHERE phone_idx = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [idx, purpose],
      )
    ).rows[0];
    if (!row) return false;
    const ok = /^\d{6}$/.test(code) && safeEqual(row.code_hash, codeHash(ctx, purpose, idx, code));
    const attempts = row.attempts + 1;
    await c.query(
      `UPDATE phone_codes SET attempts = $2::int, used_at = CASE WHEN $3::boolean OR $2::int >= $4::int THEN now() ELSE used_at END
       WHERE id = $1`,
      [row.id, attempts, ok, CODE_MAX_ATTEMPTS],
    );
    return ok;
  });
}
