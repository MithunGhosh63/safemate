import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import type { Db } from "./pool.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Code that runs right after a SQL migration, in the same transaction (e.g. encrypting old rows). */
export type MigrationHook = (client: pg.PoolClient) => Promise<void>;

/**
 * Applies SQL files from ./migrations in name order, once each.
 * Every file runs in its own transaction. An advisory lock stops two servers migrating at once.
 * A file containing the line "-- @hook" needs a matching entry in `hooks` (see data-migrations.ts).
 */
export async function migrate(
  db: Db,
  { dir = path.join(here, "migrations"), hooks = {} }: { dir?: string; hooks?: Record<string, MigrationHook> } = {},
): Promise<string[]> {
  const client = await db.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock(727001)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set(
      (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(dir, file), "utf8");
      const hook = hooks[file];
      if (/^-- @hook\b/m.test(sql) && !hook) throw new Error(`Migration ${file} needs its code hook (data-migrations.ts)`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        if (hook) await hook(client);
        await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(727001)").catch(() => {});
    client.release();
  }
  return applied;
}
