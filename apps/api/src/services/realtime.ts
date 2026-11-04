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

  constructor(private databaseUrl: string) {
    this.emitter.setMaxListeners(0);
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  private async connect(): Promise<void> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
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
