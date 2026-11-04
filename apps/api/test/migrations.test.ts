import { mkdtemp, copyFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationHooks } from "../src/db/data-migrations.ts";
import { migrate } from "../src/db/migrator.ts";
import { createPool, type Db } from "../src/db/pool.ts";
import { Keys } from "../src/lib/crypto.ts";
import { TEST_DB } from "./helpers.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, "../src/db/migrations");
const keys = new Keys("migration-test-secret-migration-test-secret");
let db: Db;

beforeAll(async () => {
  db = createPool(TEST_DB);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
});
afterAll(async () => {
  await db.end();
});

describe("upgrading a database that has plain phone numbers", () => {
  it("encrypts every existing number and removes the plain columns", async () => {
    // A database as it was before encryption (migrations 001 and 002 only)
    const old = await mkdtemp(path.join(tmpdir(), "sm-mig-"));
    for (const f of (await readdir(migrationsDir)).filter((f) => f < "003")) {
      await copyFile(path.join(migrationsDir, f), path.join(old, f));
    }
    expect(await migrate(db, { dir: old })).toEqual(["001_init.sql", "002_pin_sms_battery.sql"]);
    const u = await db.query<{ id: string }>(
      "INSERT INTO users(name, phone, password_hash) VALUES ('Old User', '+8801711999001', 'x') RETURNING id",
    );
    const c = await db.query<{ id: string }>(
      "INSERT INTO contacts(user_id, name, phone, priority) VALUES ($1, 'Old Contact', '+8801711999002', 1) RETURNING id",
      [u.rows[0]!.id],
    );
    const a = await db.query<{ id: string }>("INSERT INTO alerts(user_id, source) VALUES ($1, 'app_button') RETURNING id", [u.rows[0]!.id]);
    await db.query(
      "INSERT INTO alert_contacts(alert_id, contact_id, contact_name, contact_phone, relation, priority) VALUES ($1, $2, 'Old Contact', '+8801711999002', 'family', 1)",
      [a.rows[0]!.id, c.rows[0]!.id],
    );
    await db.query("INSERT INTO login_failures(phone) VALUES ('+8801711999001')");

    // Without the code step the upgrade refuses to run (and changes nothing).
    await expect(migrate(db)).rejects.toThrow(/needs its code hook/);

    expect(await migrate(db, { hooks: migrationHooks(keys) })).toEqual(
      expect.arrayContaining(["003_encrypt_phones.sql", "004_drop_plain_phones.sql"]),
    );

    const user = (await db.query("SELECT * FROM users")).rows[0];
    expect(user.phone).toBeUndefined();
    expect(keys.openPhone(user.phone_enc)).toBe("+8801711999001");
    expect(user.phone_idx.equals(keys.phoneIdx("+8801711999001"))).toBe(true);
    const contact = (await db.query("SELECT * FROM contacts")).rows[0];
    expect(keys.openPhone(contact.phone_enc)).toBe("+8801711999002");
    const ac = (await db.query("SELECT * FROM alert_contacts")).rows[0];
    expect(ac.contact_phone).toBeUndefined();
    expect(keys.openPhone(ac.contact_phone_enc)).toBe("+8801711999002");
    expect((await db.query("SELECT count(*)::int AS n FROM login_failures")).rows[0].n).toBe(0);

    // Nothing in these tables reads as a phone number any more (bytea shows as hex in JSON).
    for (const table of ["users", "contacts", "alert_contacts", "login_failures"]) {
      const dump = (await db.query<{ t: string | null }>(`SELECT string_agg(row_to_json(x)::text, ' ') AS t FROM ${table} x`)).rows[0]!.t ?? "";
      expect(dump).not.toMatch(/1711999/);
    }
  });

  it("ciphertext from one column cannot be read as a phone number elsewhere", () => {
    const secretBlob = keys.encrypt("device-secret");
    expect(() => keys.openPhone(secretBlob)).toThrow();
    const sealed = keys.sealPhone("+8801711999003");
    expect(sealed.enc.toString("latin1")).not.toContain("1711999003");
    // Same number, different ciphertext each time (random IV), same index.
    const again = keys.sealPhone("+8801711999003");
    expect(again.enc.equals(sealed.enc)).toBe(false);
    expect(again.idx.equals(sealed.idx)).toBe(true);
  });
});
