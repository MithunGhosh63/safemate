import type { Db, Queryable } from "../db/pool.ts";

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

/** Schedule a job. Pass a transaction client to make it part of the same transaction. */
export async function enqueueJob(
  db: Queryable,
  kind: string,
  payload: Record<string, unknown>,
  runAt: Date = new Date(),
): Promise<void> {
  await db.query("INSERT INTO jobs(kind, payload, run_at) VALUES ($1, $2, $3)", [kind, payload, runAt.toISOString()]);
}

/**
 * Polls the jobs table. Safe with several servers: rows are claimed with FOR UPDATE SKIP LOCKED,
 * and a crashed worker's claim expires after 60 s so the job is retried.
 */
export class JobWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private handlers = new Map<string, JobHandler>();

  constructor(
    private db: Db,
    private pollMs: number,
    private log: (msg: string) => void,
  ) {}

  on(kind: string, handler: JobHandler): void {
    this.handlers.set(kind, handler);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.pollMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Run all due jobs now (also used by tests). */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let count = 0;
    try {
      for (;;) {
        const claimed = await this.db.query<{ id: number; kind: string; payload: Record<string, unknown>; attempts: number }>(
          `UPDATE jobs SET locked_until = now() + interval '60 seconds', attempts = attempts + 1
           WHERE id = (
             SELECT id FROM jobs
             WHERE done_at IS NULL AND run_at <= now() AND (locked_until IS NULL OR locked_until < now())
             ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
           RETURNING id, kind, payload, attempts`,
        );
        const job = claimed.rows[0];
        if (!job) break;
        count++;
        const handler = this.handlers.get(job.kind);
        try {
          if (!handler) throw new Error(`no handler for ${job.kind}`);
          await handler(job.payload);
          await this.db.query("UPDATE jobs SET done_at = now(), locked_until = NULL WHERE id = $1", [job.id]);
        } catch (err) {
          const msg = (err as Error).message;
          this.log(`job ${job.id} (${job.kind}) failed: ${msg}`);
          const giveUp = job.attempts >= 5;
          await this.db.query(
            `UPDATE jobs SET last_error = $2, locked_until = NULL,
               run_at = now() + (interval '5 seconds' * attempts),
               done_at = CASE WHEN $3 THEN now() ELSE NULL END
             WHERE id = $1`,
            [job.id, msg, giveUp],
          );
        }
      }
    } finally {
      this.running = false;
    }
    return count;
  }
}
