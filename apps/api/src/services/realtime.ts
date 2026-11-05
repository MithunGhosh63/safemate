import { EventEmitter } from "node:events";
import pg from "pg";
import type { Queryable } from "../db/pool.ts";

const CHANNEL = "safemate_events";

export interface RealtimeEvent {
  alertId: string;
  userId: string;
  kind: string;
}

/**
 * Fan-out of alert changes to open browser streams (SSE).
 * Uses PostgreSQL LISTEN/NOTIFY, so it also works when several API servers run behind a load balancer.
 */
export class Realtime {
  private emitter = new EventEmitter();
  private client: pg.Client | null = null;
  private stopped = false;
  private beat: NodeJS.Timeout | null = null;

  /**
   * `beatMs`: how often the listening connection is checked. After a laptop sleeps, or a network
   * blip, a connection can die without any error, and live updates would silently stop; a
   * check that gets no answer within `beatTimeoutMs` replaces the connection.
   */
  constructor(
    private databaseUrl: string,
    private beatMs = 30_000,
    private beatTimeoutMs = 10_000,
  ) {
    this.emitter.setMaxListeners(0);
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  private async connect(): Promise<void> {
    const client = new pg.Client({ connectionString: this.databaseUrl, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
    client.on("notification", (msg) => {
      if (msg.channel !== CHANNEL || !msg.payload) return;
      try {
        const ev = JSON.parse(msg.payload) as RealtimeEvent;
        this.emitter.emit(`alert:${ev.alertId}`, ev);
        this.emitter.emit(`user:${ev.userId}`, ev);
      } catch {
        /* ignore malformed payloads */
      }
    });
    client.on("error", () => this.reconnect(client));
    client.on("end", () => this.reconnect(client));
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    this.client = client;
    this.startBeat(client);
  }

  private startBeat(client: pg.Client) {
    if (this.beat) clearInterval(this.beat);
    this.beat = setInterval(() => {
      if (this.client !== client) return;
      const answered = client.query("SELECT 1").then(
        () => true,
        () => false,
      );
      const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), this.beatTimeoutMs).unref());
      void Promise.race([answered, timeout]).then((ok) => {
        if (ok || this.client !== client) return;
        this.reconnect(client);
        void client.end().catch(() => {});
      });
    }, this.beatMs);
    this.beat.unref();
  }

  private reconnect(old: pg.Client) {
    if (this.client !== old || this.stopped) return;
    this.client = null;
    this.scheduleConnect();
  }

  private scheduleConnect() {
    setTimeout(() => {
      if (this.stopped) return;
      this.connect().catch(() => this.scheduleConnect());
    }, 2000).unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => {});
  }

  subscribe(topic: `alert:${string}` | `user:${string}`, fn: (ev: RealtimeEvent) => void): () => void {
    this.emitter.on(topic, fn);
    return () => this.emitter.off(topic, fn);
  }
}

/** Publish inside or outside a transaction. Inside a transaction, delivery happens at COMMIT. */
export async function publish(db: Queryable, ev: RealtimeEvent): Promise<void> {
  await db.query("SELECT pg_notify($1, $2)", [CHANNEL, JSON.stringify(ev)]);
}
