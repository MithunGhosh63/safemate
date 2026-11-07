import type { Keys } from "./crypto.ts";

/**
 * Names (hers, her people's) and trip notes are stored encrypted, like phone numbers (P15):
 * a stolen database or backup doesn't show who trusts whom. They are kept as text,
 * "enc1:" + base64url(AES-256-GCM, associated data "name"), so SQL can still copy them
 * between tables (contacts → alert_contacts, trip_followers) without the key.
 *
 * Writing: every place that stores a name calls sealName(). Reading: the database client
 * opens every "enc1:" value in every result (see db/pool.ts), so no reader can forget.
 * A test checks that no name is ever stored in plain text.
 */
export const SEALED = "enc1:";
const AAD = "name";

let keys: Keys | null = null;

/** Called once at start-up (and by tests) with the server's keys. */
export function useNameKeys(k: Keys): void {
  keys = k;
}

function need(): Keys {
  if (!keys) throw new Error("name keys not set");
  return keys;
}

export function sealName(plain: string): string;
export function sealName(plain: string | null | undefined): string | null;
export function sealName(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined) return null;
  if (plain.startsWith(SEALED)) return plain; // already sealed (copied from another row)
  return SEALED + need().encrypt(plain, AAD).toString("base64url");
}

/** With explicit keys: migrations and key changes. */
export function sealNameWith(k: Keys, plain: string): string {
  return SEALED + k.encrypt(plain, AAD).toString("base64url");
}

export function openName(value: string): string {
  if (!value.startsWith(SEALED) || !keys) return value;
  try {
    return keys.decrypt(Buffer.from(value.slice(SEALED.length), "base64url"), AAD);
  } catch {
    return value; // a wrong key is caught at start-up (db/keys.ts); never crash a read here
  }
}

/** Event data: names and notes inside the timeline are sealed too. */
export function sealEventData(data: Record<string, unknown>, k?: Keys): Record<string, unknown> {
  const seal = (s: string) => (k ? (s.startsWith(SEALED) ? s : sealNameWith(k, s)) : sealName(s));
  const out: Record<string, unknown> = { ...data };
  for (const f of EVENT_FIELDS) if (typeof out[f] === "string") out[f] = seal(out[f] as string);
  if (Array.isArray(out.names)) out.names = out.names.map((n) => (typeof n === "string" ? seal(n) : n));
  return out;
}
const EVENT_FIELDS = ["name", "note", "contactName", "vehicle"];

/** Every column that holds a name or a note: [table, id column, column]. */
export const NAME_COLUMNS: [string, string, string][] = [
  ["users", "id", "name"],
  ["users", "id", "sms_name"],
  ["contacts", "id", "name"],
  ["alert_contacts", "id", "contact_name"],
  ["trip_followers", "id", "contact_name"],
  ["locate_requests", "id", "contact_name"],
  ["trips", "id", "note"],
  ["trips", "id", "vehicle"],
  ["messages", "id", "body"],
  ["messages", "id", "sender_name"],
  ["feed_posts", "id", "body"],
  ["feed_posts", "id", "area"],
  ["feed_comments", "id", "body"],
];

type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/**
 * (Re)seals every name with `k`: plain ones (the first migration) and ones the database client
 * has just opened with the previous key (a change of APP_SECRET). Returns how many.
 */
export async function sealAllNames(c: Q, k: Keys): Promise<number> {
  let n = 0;
  // A column added by a later migration doesn't exist yet when migration 019 runs.
  const have = new Set(
    (
      await c.query(
        "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = current_schema()",
      )
    ).rows.map((r) => r.c as string),
  );
  for (const [table, id, col] of NAME_COLUMNS) {
    if (!have.has(`${table}.${col}`)) continue;
    const rows = (await c.query(`SELECT ${id} AS id, ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL`)).rows;
    for (const r of rows) {
      const v = r.v as string;
      if (v.startsWith(SEALED)) throw new Error(`${table}.${col}: a name could not be opened with these keys`);
      await c.query(`UPDATE ${table} SET ${col} = $2 WHERE ${id} = $1`, [r.id, sealNameWith(k, v)]);
      n++;
    }
  }
  const events = (
    await c.query("SELECT id, data FROM alert_events WHERE data ?| array['name', 'names', 'note', 'contactName', 'vehicle']")
  ).rows;
  for (const e of events) {
    const plain = e.data as Record<string, unknown>;
    if (JSON.stringify(plain).includes(SEALED)) throw new Error("alert_events: a name could not be opened with these keys");
    await c.query("UPDATE alert_events SET data = $2 WHERE id = $1", [e.id, sealEventData(plain, k)]);
    n++;
  }
  return n;
}

/** Opens every sealed string in query results, nested ones (jsonb) included. */
export function openDeep(v: unknown): unknown {
  if (typeof v === "string") return v.startsWith(SEALED) ? openName(v) : v;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = openDeep(v[i]);
    return v;
  }
  if (v && typeof v === "object" && !Buffer.isBuffer(v)) {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) o[k] = openDeep(o[k]);
  }
  return v;
}
