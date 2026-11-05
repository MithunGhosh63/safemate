import type { SignedInSession } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import type { Queryable } from "../db/pool.ts";

/** A short, readable name for a browser, from its User-Agent ("Chrome", "Android"). Unknown parts stay null. */
export function deviceOf(ua: string | null): { browser: string | null; os: string | null } {
  const u = ua ?? "";
  const browser = /SamsungBrowser/.test(u)
    ? "Samsung Internet"
    : /EdgA?\//.test(u)
      ? "Edge"
      : /OPR\/|Opera/.test(u)
        ? "Opera"
        : /Firefox\/|FxiOS/.test(u)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(u)
            ? "Chrome"
            : /Safari\//.test(u)
              ? "Safari"
              : null;
  const os = /Android/.test(u)
    ? "Android"
    : /iPhone/.test(u)
      ? "iPhone"
      : /iPad/.test(u)
        ? "iPad"
        : /Windows/.test(u)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(u)
            ? "Mac"
            : /Linux|X11/.test(u)
              ? "Linux"
              : null;
  return { browser, os };
}

export async function listSessions(db: Queryable, userId: string, currentId: string): Promise<SignedInSession[]> {
  const r = await db.query<{ id: string; user_agent: string | null; created_at: string; last_seen_at: string }>(
    "SELECT id, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY last_seen_at DESC",
    [userId],
  );
  return r.rows
    .map((s) => ({
      id: s.id,
      ...deviceOf(s.user_agent),
      signedInAt: s.created_at,
      lastActiveAt: s.last_seen_at,
      current: s.id === currentId,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

/**
 * Tell her on her phones that someone signed in. If it wasn't her, someone knows her password:
 * the message says where to sign them out.
 */
export function notifyNewLogin(ctx: Ctx, userId: string, ua: string | undefined): void {
  const { browser, os } = deviceOf(ua ?? null);
  const where = [browser, os].filter(Boolean).join(" on ") || "a new device";
  void ctx.push
    .toUser(userId, {
      title: "New sign-in to SafeMate",
      body: `${where}. If this wasn't you, open Settings → "Where you're signed in" and change your password. নতুন ডিভাইসে লগইন হয়েছে।`,
      url: "/settings#sessions",
      tag: "new-login",
    })
    .catch(() => {});
}
