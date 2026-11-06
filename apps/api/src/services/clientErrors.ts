import type { ClientErrorInput, ClientErrorRow } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { sha256Hex } from "../lib/crypto.ts";
import { deviceOf } from "./sessions.ts";

/**
 * Errors from people's phones, so problems on real devices are seen without anyone reporting
 * them. Grouped (same kind + message + first stack line = one row with a count), at most
 * MAX_ROWS kinds kept, 30 days. Scrubbed again here: long digit runs (phone numbers) and the
 * secret part of contact links never get stored.
 */
const MAX_ROWS = 500;

export function scrub(s: string): string {
  return s
    .replace(/\/(a|c|f)\/[A-Za-z0-9._~-]+/g, "/$1/:token")
    .replace(/[?#][^\s)]*/g, "")
    .replace(/\+?\d[\d\s-]{6,}\d/g, "#");
}

export async function recordClientError(ctx: Ctx, input: ClientErrorInput, userAgent: string | undefined): Promise<void> {
  const message = scrub(input.message).slice(0, 300);
  const stack = input.stack ? scrub(input.stack).split("\n").slice(0, 8).join("\n").slice(0, 1500) : null;
  const path = scrub(input.path).slice(0, 120);
  const { browser, os } = deviceOf(userAgent ?? null);
  const fingerprint = sha256Hex(`${input.kind}\n${message}\n${stack?.split("\n")[1] ?? ""}`);
  await ctx.db.query(
    `INSERT INTO client_errors(fingerprint, kind, message, stack, path, browser, os, build)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8
     WHERE EXISTS (SELECT 1 FROM client_errors WHERE fingerprint = $1) OR (SELECT count(*) FROM client_errors) < $9
     ON CONFLICT (fingerprint) DO UPDATE SET count = client_errors.count + 1, last_at = now(),
       path = EXCLUDED.path, browser = EXCLUDED.browser, os = EXCLUDED.os, build = EXCLUDED.build`,
    [fingerprint, input.kind, message, stack, path, browser, os, input.build?.slice(0, 80) ?? null, MAX_ROWS],
  );
}

export async function recentClientErrors(ctx: Ctx): Promise<{ last24h: number; rows: ClientErrorRow[] }> {
  const total = await ctx.db.query<{ n: number }>(
    "SELECT COALESCE(sum(count), 0)::int AS n FROM client_errors WHERE last_at > now() - interval '24 hours'",
  );
  const r = await ctx.db.query<{
    kind: ClientErrorRow["kind"];
    message: string;
    stack: string | null;
    path: string | null;
    browser: string | null;
    os: string | null;
    count: number;
    last_at: string;
  }>(
    "SELECT kind, message, stack, path, browser, os, count, last_at FROM client_errors WHERE last_at > now() - interval '7 days' ORDER BY last_at DESC LIMIT 20",
  );
  return {
    last24h: total.rows[0]!.n,
    rows: r.rows.map((x) => ({
      kind: x.kind,
      message: x.message,
      stack: x.stack,
      path: x.path,
      browser: x.browser,
      os: x.os,
      count: x.count,
      lastAt: x.last_at,
    })),
  };
}
