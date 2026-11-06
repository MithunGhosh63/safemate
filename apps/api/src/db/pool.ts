import pg from "pg";
import { openDeep } from "../lib/names.ts";

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

// Return timestamps as ISO strings and bigint/numeric ids as numbers where safe.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

type Res = pg.QueryResult | pg.QueryResult[];
const openResult = (res: Res) => {
  for (const r of Array.isArray(res) ? res : [res]) if (r?.rows) for (const row of r.rows) openDeep(row);
  return res;
};

/** Every query result passes through here, so sealed names come out readable (lib/names.ts). */
class OpeningClient extends pg.Client {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override query(...args: any[]): any {
    const last = args[args.length - 1];
    if (typeof last === "function") {
      args[args.length - 1] = (err: Error | null, res: Res) => last(err, err ? res : openResult(res));
      return (super.query as (...a: unknown[]) => unknown)(...args);
    }
    const r = (super.query as (...a: unknown[]) => unknown)(...args) as Promise<Res> | undefined;
    return r && typeof r.then === "function" ? r.then(openResult) : r;
  }
}

export function createPool(databaseUrl: string): Db {
  // keepAlive: notice dead connections (laptop sleep, network blips) instead of hanging on them.
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
    Client: OpeningClient,
  });
  pool.on("error", (err) => {
    // An idle client errored (e.g. DB restarted). Log; the pool will create new clients.
    console.error("[db] idle client error", err.message);
  });
  return pool;
}

/** Run `fn` inside a transaction. Rolls back on any error. */
export async function tx<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
