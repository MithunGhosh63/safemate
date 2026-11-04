import type { Config } from "../config.ts";
import type { Db } from "../db/pool.ts";
import type { Keys } from "../lib/crypto.ts";

/**
 * SMS sent by the server: password-reset and verification codes, invites, and alert SMS to
 * contacts who can't get notifications. Off in production until a gateway is configured.
 * (The SafeMate Guard sends its own SMS from its SIM; that path doesn't use this.)
 */
export type SmsPurpose = "code" | "invite" | "alert" | "trip";

export interface SmsProvider {
  readonly name: string;
  /** `to` is "+8801XXXXXXXXX". Throws when the gateway refuses. */
  send(to: string, text: string): Promise<void>;
}

type FetchFn = typeof fetch;
const TIMEOUT_MS = 10_000;
const isGsmText = (s: string) => /^[\x20-\x7E\n\r]*$/.test(s);

/** Prints instead of sending (development); tests read `sent`. */
export class LogProvider implements SmsProvider {
  readonly name = "log";
  readonly sent: { to: string; text: string }[] = [];
  constructor(private log: (msg: string) => void) {}
  async send(to: string, text: string) {
    this.sent.push({ to, text });
    this.log(`[sms] to ${to}: ${text}`);
  }
}

/** sms.net.bd (Alpha SMS). POST https://api.sms.net.bd/sendsms, answer { error: 0 } on success. */
export class SmsNetBdProvider implements SmsProvider {
  readonly name = "smsnetbd";
  constructor(
    private apiKey: string,
    private senderId: string,
    private fetchFn: FetchFn = fetch,
  ) {}
  async send(to: string, text: string) {
    const form = new URLSearchParams({ api_key: this.apiKey, msg: text, to: to.replace(/^\+/, "") });
    if (this.senderId) form.set("sender_id", this.senderId);
    const res = await this.fetchFn("https://api.sms.net.bd/sendsms", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => null)) as { error?: number; msg?: string } | null;
    if (!res.ok || !data || data.error !== 0) throw new Error(`sms.net.bd: ${data?.error ?? res.status} ${data?.msg ?? ""}`.trim());
  }
}

/** bulksmsbd.net. GET /api/smsapi, answer { response_code: 202 } on success. */
export class BulkSmsBdProvider implements SmsProvider {
  readonly name = "bulksmsbd";
  constructor(
    private apiKey: string,
    private senderId: string,
    private fetchFn: FetchFn = fetch,
  ) {}
  async send(to: string, text: string) {
    const q = new URLSearchParams({
      api_key: this.apiKey,
      type: isGsmText(text) ? "text" : "unicode",
      number: to.replace(/^\+/, ""),
      senderid: this.senderId,
      message: text,
    });
    // The key travels in the query string here (their API): never log this URL.
    const res = await this.fetchFn(`https://bulksmsbd.net/api/smsapi?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const data = (await res.json().catch(() => null)) as { response_code?: number; error_message?: string } | null;
    if (!res.ok || !data || data.response_code !== 202) {
      throw new Error(`bulksmsbd: ${data?.response_code ?? res.status} ${data?.error_message ?? ""}`.trim());
    }
  }
}

export class Sms {
  readonly provider: SmsProvider | null;

  constructor(
    private config: Config,
    private db: Db,
    private keys: Keys,
    private log: (msg: string) => void,
    provider?: SmsProvider,
  ) {
    const c = config.sms;
    this.provider =
      provider ??
      (c.provider === "log"
        ? new LogProvider(log)
        : c.provider === "smsnetbd" && c.apiKey
          ? new SmsNetBdProvider(c.apiKey, c.senderId)
          : c.provider === "bulksmsbd" && c.apiKey
            ? new BulkSmsBdProvider(c.apiKey, c.senderId)
            : null);
    if (c.provider !== "none" && c.provider !== "log" && !this.provider) log("[sms] SMS_API_KEY missing: server SMS is off");
  }

  get enabled(): boolean {
    return this.provider !== null;
  }
  get alertsEnabled(): boolean {
    return this.enabled && this.config.sms.alerts;
  }

  /** Sends one SMS. False if SMS is off, the daily limit is reached, or the gateway refused. */
  async send(to: string, text: string, purpose: SmsPurpose): Promise<boolean> {
    if (!this.provider) return false;
    const toIdx = this.keys.phoneIdx(to);
    const today = await this.db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM sms_log WHERE ok AND created_at > now() - interval '1 day'",
    );
    if ((today.rows[0]?.n ?? 0) >= this.config.sms.dailyLimit) {
      await this.record(toIdx, purpose, false, "daily_limit");
      this.log("[sms] daily limit reached: not sent");
      return false;
    }
    try {
      await this.provider.send(to, text);
      await this.record(toIdx, purpose, true, null);
      return true;
    } catch (err) {
      const msg = (err as Error).message.slice(0, 200);
      await this.record(toIdx, purpose, false, msg);
      this.log(`[sms] failed (${purpose}): ${msg}`);
      return false;
    }
  }

  // The log keeps the keyed index of the number, never the number or the text.
  private async record(toIdx: Buffer, purpose: SmsPurpose, ok: boolean, error: string | null) {
    await this.db
      .query("INSERT INTO sms_log(to_idx, purpose, ok, error) VALUES ($1, $2, $3, $4)", [toIdx, purpose, ok, error])
      .catch(() => {});
  }
}
