import type { Device } from "@safemate/shared";
import type { FastifyRequest } from "fastify";
import type { Ctx } from "../ctx.ts";
import type { Queryable } from "../db/pool.ts";
import { hmacSha256, randomToken, safeEqual, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/http.ts";

export const MAX_DEVICES = 3;
/** Allowed difference between the device clock and the server clock. */
const MAX_SKEW_SEC = 300;

interface DeviceRow {
  id: string;
  user_id: string;
  name: string;
  secret_enc: Buffer;
  battery_pct: number | null;
  firmware: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export function toDevice(d: DeviceRow): Device {
  return {
    id: d.id,
    name: d.name,
    batteryPct: d.battery_pct,
    firmware: d.firmware,
    lastSeenAt: d.last_seen_at,
    createdAt: d.created_at,
  };
}

export async function listDevices(db: Queryable, userId: string): Promise<Device[]> {
  const r = await db.query<DeviceRow>(
    "SELECT * FROM devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at",
    [userId],
  );
  return r.rows.map(toDevice);
}

export async function createDevice(ctx: Ctx, userId: string, name: string) {
  const count = await ctx.db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM devices WHERE user_id = $1 AND revoked_at IS NULL",
    [userId],
  );
  if ((count.rows[0]?.n ?? 0) >= MAX_DEVICES) throw new HttpError(409, "device_limit");
  const secret = randomToken(32);
  const r = await ctx.db.query<DeviceRow>(
    "INSERT INTO devices(user_id, name, secret_enc) VALUES ($1, $2, $3) RETURNING *",
    [userId, name, ctx.keys.encrypt(secret)],
  );
  const d = r.rows[0]!;
  return { device: toDevice(d), deviceId: d.id, deviceSecret: secret };
}

export interface AuthedDevice {
  id: string;
  userId: string;
  name: string;
}

/**
 * Device request signing (see docs/DEVICE_API.md):
 *   X-SM-Device:    device id (uuid)
 *   X-SM-Timestamp: unix seconds
 *   X-SM-Nonce:     random string, 8–64 chars, never reused
 *   X-SM-Signature: hex(HMAC-SHA256(secret, METHOD \n PATH \n TIMESTAMP \n NONCE \n hex(SHA256(body))))
 * PATH includes the query string. The secret itself is never sent over the network.
 */
export async function authenticateDevice(ctx: Ctx, req: FastifyRequest): Promise<AuthedDevice> {
  const fail = (code: string) => new HttpError(401, code);
  const id = String(req.headers["x-sm-device"] ?? "");
  const ts = String(req.headers["x-sm-timestamp"] ?? "");
  const nonce = String(req.headers["x-sm-nonce"] ?? "");
  const sig = String(req.headers["x-sm-signature"] ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{9,11}$/.test(ts) || !/^[A-Za-z0-9_-]{8,64}$/.test(nonce) || !/^[0-9a-f]{64}$/i.test(sig)) {
    throw fail("device_auth_missing");
  }
  if (Math.abs(Date.now() / 1000 - Number(ts)) > MAX_SKEW_SEC) throw fail("device_clock_skew");

  const r = await ctx.db.query<DeviceRow>("SELECT * FROM devices WHERE id = $1", [id]);
  const d = r.rows[0];
  if (!d || d.revoked_at) throw fail("device_unknown");

  const secret = ctx.keys.decrypt(d.secret_enc);
  const body = req.rawBody ?? "";
  const canonical = `${req.method}\n${req.url}\n${ts}\n${nonce}\n${sha256Hex(body)}`;
  const expected = hmacSha256(secret, canonical);
  if (!safeEqual(Buffer.from(sig, "hex"), expected)) throw fail("device_bad_signature");

  // Replay protection: each nonce may be used once (kept for longer than the allowed clock skew).
  const ins = await ctx.db.query("INSERT INTO device_nonces(device_id, nonce) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
    id,
    nonce,
  ]);
  if (ins.rowCount === 0) throw fail("device_replay");

  return { id: d.id, userId: d.user_id, name: d.name };
}

/** Signs a request exactly like the firmware must. Used by tests and the device simulator. */
export function signDeviceRequest(
  secret: string,
  method: string,
  path: string,
  body: string,
  nowSec = Math.floor(Date.now() / 1000),
  nonce = randomToken(12),
): Record<string, string> {
  const canonical = `${method}\n${path}\n${nowSec}\n${nonce}\n${sha256Hex(body)}`;
  return {
    "x-sm-timestamp": String(nowSec),
    "x-sm-nonce": nonce,
    "x-sm-signature": hmacSha256(secret, canonical).toString("hex"),
  };
}
