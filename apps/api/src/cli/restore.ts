// npm run restore -- <file> --yes
// Replaces everything in the database with the backup. Stop SafeMate first, and start it again
// with the SAME APP_SECRET the backup was made with (it refuses to start otherwise).
import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.ts";
import { findPgTool, listBackups, pgEnv, run } from "../services/backup.ts";

const config = loadConfig();
const args = process.argv.slice(2).filter((a) => a !== "--");
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("Which backup? npm run restore -- <file> --yes");
  const all = config.backup.dir ? await listBackups(config.backup.dir) : [];
  for (const b of all.slice(0, 5)) console.error(`  ${b.file}`);
  process.exit(1);
}
// npm runs this inside apps/api; a relative path means relative to where she typed the command.
const full = path.resolve(process.env.INIT_CWD ?? process.cwd(), file);
if (!existsSync(full)) {
  console.error(`No such file: ${full}`);
  process.exit(1);
}
if (!args.includes("--yes")) {
  console.error(`This replaces everything in the database with ${path.basename(full)}.`);
  console.error("Stop SafeMate first, then run again with --yes.");
  process.exit(1);
}
const env = pgEnv(config.databaseUrl);
const pgRestore = await findPgTool("pg_restore", config.backup.pgBin);
await run(pgRestore, ["--list", full], env); // refuses a damaged file before touching the database
await run(
  pgRestore,
  ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", "--dbname", env.PGDATABASE!, full],
  env,
);
console.log(`Restored from ${full}. Start SafeMate with the same APP_SECRET as when the backup was made.`);
