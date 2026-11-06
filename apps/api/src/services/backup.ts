import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Queryable } from "../db/pool.ts";

/**
 * Database backups made by the server itself, for setups without the Docker backup service
 * (a laptop running SafeMate). One compressed pg_dump file a day in BACKUP_DIR, old ones
 * removed after BACKUP_KEEP_DAYS. Works on Windows: pg_dump is looked for in PG_BIN, on the
 * PATH, then in the usual "C:\Program Files\PostgreSQL\<version>\bin".
 *
 * Phone numbers inside stay encrypted with a key made from APP_SECRET: keep APP_SECRET apart
 * from the backups (a password manager), or the numbers can't be read after a restore.
 */

export interface BackupOptions {
  databaseUrl: string;
  dir: string;
  keepDays: number;
  pgBin?: string;
}

export interface BackupStatus {
  ok: boolean;
  at: string;
  file?: string;
  bytes?: number;
  error?: string;
}

const PREFIX = "safemate-";
const EXT = ".dump";

/** Finds a PostgreSQL program (pg_dump, pg_restore). */
export async function findPgTool(name: "pg_dump" | "pg_restore", pgBin?: string): Promise<string> {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  if (pgBin) return path.join(pgBin, exe);
  if (await runs(exe, ["--version"])) return exe;
  if (process.platform === "win32") {
    for (const v of ["18", "17", "16", "15", "14"]) {
      for (const root of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
        const p = root && path.join(root, "PostgreSQL", v, "bin", exe);
        if (p && existsSync(p)) return p;
      }
    }
  }
  throw new Error(`${name} not found: install PostgreSQL's client tools, or set PG_BIN to the folder that has ${exe}`);
}

function runs(cmd: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: "ignore" });
    p.on("error", () => resolve(false));
    p.on("exit", (code) => resolve(code === 0));
  });
}

/** Connection details as PG* variables, so the password never appears in a process list. */
export function pgEnv(databaseUrl: string): NodeJS.ProcessEnv {
  const u = new URL(databaseUrl);
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
  };
}

export function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += String(d)));
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || `${cmd} exited with ${code}`))));
  });
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

/** One backup now. Never throws: the result says what happened. */
export async function makeBackup(o: BackupOptions, now = new Date()): Promise<BackupStatus> {
  const at = now.toISOString();
  const file = path.join(o.dir, `${PREFIX}${stamp(now)}${EXT}`);
  try {
    await mkdir(o.dir, { recursive: true });
    const pgDump = await findPgTool("pg_dump", o.pgBin);
    await run(pgDump, ["--format=custom", "--no-owner", "--no-privileges", "--file", `${file}.partial`], pgEnv(o.databaseUrl));
    await rename(`${file}.partial`, file); // a half-written file never looks like a backup
    await chmod(file, 0o600).catch(() => {}); // owner only (no effect on Windows)
    await removeOld(o.dir, o.keepDays, now);
    return { ok: true, at, file, bytes: (await stat(file)).size };
  } catch (err) {
    await rm(`${file}.partial`, { force: true }).catch(() => {});
    return { ok: false, at, error: (err as Error).message.slice(0, 300) };
  }
}

export async function listBackups(dir: string): Promise<{ file: string; at: Date; bytes: number }[]> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.startsWith(PREFIX) && n.endsWith(EXT));
  const out = [];
  for (const n of names) {
    const s = await stat(path.join(dir, n));
    out.push({ file: path.join(dir, n), at: s.mtime, bytes: s.size });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

async function removeOld(dir: string, keepDays: number, now: Date) {
  const cutoff = now.getTime() - keepDays * 86_400_000;
  const all = await listBackups(dir);
  // Always keep the newest one, however old the others are.
  for (const b of all.slice(1)) if (b.at.getTime() < cutoff) await rm(b.file, { force: true });
  for (const n of await readdir(dir)) if (n.endsWith(".partial")) await rm(path.join(dir, n), { force: true });
}

/** The last result, for the admin page. */
export async function saveBackupStatus(db: Queryable, s: BackupStatus): Promise<void> {
  const value = JSON.stringify({ ...s, file: s.file ? path.basename(s.file) : undefined });
  await db.query(
    "INSERT INTO app_meta(key, value) VALUES ('backup_last', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [value],
  );
}

export async function readBackupStatus(db: Queryable): Promise<BackupStatus | null> {
  const r = await db.query<{ value: string }>("SELECT value FROM app_meta WHERE key = 'backup_last'");
  return r.rows[0] ? (JSON.parse(r.rows[0].value) as BackupStatus) : null;
}
