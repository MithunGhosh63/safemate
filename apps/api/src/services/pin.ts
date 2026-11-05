import type { FastifyRequest } from "fastify";
import type { Ctx } from "../ctx.ts";
import { HttpError, badRequest, clientIp } from "../lib/http.ts";
import { verifyPassword } from "../lib/password.ts";
import { securityEvent } from "./auth.ts";

export type PinResult = "safe" | "duress" | "password";

/**
 * Checks what she typed to end an alert.
 * - No PIN set: "safe" (holding the button is enough), unless `requireSecret`: then the
 *   account password is needed (ending a silent alert must never be possible with nothing).
 * - Safe PIN: "safe". Account password with no PIN set: "safe".
 * - Account password while a PIN is set: "password". Her phone treats it like "safe", but her
 *   people are asked to check on her: whoever has her phone may know her password, not her PIN (P28).
 * - Duress PIN: "duress" — the caller must make it look exactly like "safe".
 */
export async function checkAlertPin(
  ctx: Ctx,
  req: FastifyRequest,
  userId: string,
  input: { pin?: string; password?: string },
  { requireSecret = false }: { requireSecret?: boolean } = {},
): Promise<PinResult> {
  const r = await ctx.db.query<{ safe_pin_hash: string | null; duress_pin_hash: string | null; password_hash: string }>(
    "SELECT safe_pin_hash, duress_pin_hash, password_hash FROM users WHERE id = $1",
    [userId],
  );
  const u = r.rows[0]!;
  const hasPin = !!(u.safe_pin_hash && u.duress_pin_hash);
  if (!hasPin && !requireSecret) return "safe";

  if (input.pin && hasPin) {
    // Check both so the time taken does not reveal which PIN was typed.
    const [isSafe, isDuress] = await Promise.all([
      verifyPassword(u.safe_pin_hash!, input.pin),
      verifyPassword(u.duress_pin_hash!, input.pin),
    ]);
    if (isDuress) return "duress";
    if (isSafe) return "safe";
    await securityEvent(ctx.db, userId, "wrong_alert_pin", clientIp(req), {});
    throw new HttpError(403, "wrong_pin");
  }
  if (input.password) {
    if (await verifyPassword(u.password_hash, input.password)) return hasPin ? "password" : "safe";
    await securityEvent(ctx.db, userId, "wrong_alert_password", clientIp(req), {});
    throw new HttpError(403, "wrong_password");
  }
  throw badRequest(hasPin ? "pin_required" : "password_required");
}
