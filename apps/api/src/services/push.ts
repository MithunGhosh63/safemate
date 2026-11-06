import webpush from "web-push";
import type { Config } from "../config.ts";
import type { Db } from "../db/pool.ts";

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** keep showing until the user taps it */
  requireInteraction?: boolean;
  /** buttons on the notification (Android/desktop); the service worker posts the answer itself */
  actions?: { action: string; title: string }[];
  /** where a button's answer goes (a signed link, so it works without opening the app) */
  answerUrl?: string;
  /** her app language, for the short "thanks" the service worker shows after a button */
  lang?: string;
}

interface SubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Web Push sender. If VAPID keys are not configured, messages are logged and skipped,
 * so the rest of the alert flow keeps working.
 */
export class Push {
  readonly enabled: boolean;
  readonly sent: { target: string; msg: PushMessage }[] = []; // kept for tests

  constructor(
    private db: Db,
    private config: Config,
    private log: (msg: string) => void,
  ) {
    this.enabled = !!config.vapid;
    if (config.vapid) webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
  }

  get publicKey(): string | null {
    return this.config.vapid?.publicKey ?? null;
  }

  async toContact(contactId: string, msg: PushMessage): Promise<number> {
    const subs = await this.db.query<SubRow>(
      "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE contact_id = $1",
      [contactId],
    );
    return this.sendAll(subs.rows, msg, `contact:${contactId}`);
  }

  async toUser(userId: string, msg: PushMessage): Promise<number> {
    const subs = await this.db.query<SubRow>(
      "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
      [userId],
    );
    return this.sendAll(subs.rows, msg, `user:${userId}`);
  }

  private async sendAll(subs: SubRow[], msg: PushMessage, target: string): Promise<number> {
    if (this.config.env === "test") {
      this.sent.push({ target, msg });
      return subs.length;
    }
    if (!this.enabled || subs.length === 0) return 0;
    let ok = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify(msg),
            { TTL: 60 * 30, urgency: "high" },
          );
          ok++;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            // Subscription expired or the user turned notifications off.
            await this.db.query("DELETE FROM push_subscriptions WHERE id = $1", [s.id]).catch(() => {});
          } else {
            this.log(`push to ${target} failed: ${(err as Error).message}`);
          }
        }
      }),
    );
    return ok;
  }
}
