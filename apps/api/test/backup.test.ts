import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listBackups, makeBackup, pgEnv, readBackupStatus, saveBackupStatus } from "../src/services/backup.ts";
import { setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
let dir: string;
beforeAll(async () => {
  env = await setup();
  dir = await mkdtemp(path.join(os.tmpdir(), "safemate-backup-"));
});
afterAll(async () => {
  await env.close();
  await rm(dir, { recursive: true, force: true });
});

describe("backups made by the server", () => {
  it("passes the password in the environment, not on the command line", () => {
    const e = pgEnv("postgres://safe%40mate:p%40ss@db.local:5433/safemate_x");
    expect(e).toMatchObject({ PGHOST: "db.local", PGPORT: "5433", PGUSER: "safe@mate", PGPASSWORD: "p@ss", PGDATABASE: "safemate_x" });
  });

  it("writes a compressed dump, removes old ones, keeps the newest, and records the result", async () => {
    const old = path.join(dir, "safemate-20200101-000000.dump");
    await writeFile(old, "old");
    const t = new Date(Date.now() - 20 * 86_400_000);
    await utimes(old, t, t);
    await writeFile(path.join(dir, "safemate-x.dump.partial"), "half");

    const s = await makeBackup({ databaseUrl: env.ctx.config.databaseUrl, dir, keepDays: 14 });
    expect(s.error).toBeUndefined();
    expect(s.ok).toBe(true);
    expect(s.bytes).toBeGreaterThan(1000);
    const names = await readdir(dir);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^safemate-\d{8}-\d{6}\.dump$/);
    expect((await listBackups(dir))[0]!.file).toBe(s.file);

    await saveBackupStatus(env.ctx.db, s);
    expect(await readBackupStatus(env.ctx.db)).toMatchObject({ ok: true, file: names[0] });
  });

  it("reports a failure instead of throwing", async () => {
    const s = await makeBackup({ databaseUrl: "postgres://nobody:wrong@127.0.0.1:1/none", dir, keepDays: 14 });
    expect(s.ok).toBe(false);
    expect(s.error).toBeTruthy();
    expect((await readdir(dir)).some((n) => n.endsWith(".partial"))).toBe(false);
  });
});
