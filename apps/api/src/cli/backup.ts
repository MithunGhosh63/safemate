// npm run backup             → one backup now, into BACKUP_DIR (default ./backups)
// npm run backup -- --list   → the backups there, newest first
import { loadConfig } from "../config.ts";
import { listBackups, makeBackup } from "../services/backup.ts";

const config = loadConfig();
const dir = config.backup.dir;
if (!dir) {
  console.error("BACKUP_DIR is empty, so backups are off.");
  process.exit(1);
}
if (process.argv.includes("--list")) {
  const all = await listBackups(dir);
  if (!all.length) console.log(`No backups in ${dir}`);
  for (const b of all) console.log(`${b.at.toLocaleString()}  ${Math.round(b.bytes / 1024)} KB  ${b.file}`);
} else {
  const s = await makeBackup({ databaseUrl: config.databaseUrl, ...config.backup });
  if (!s.ok) {
    console.error(`Backup failed: ${s.error}`);
    process.exit(1);
  }
  console.log(`Backup saved: ${s.file} (${Math.round((s.bytes ?? 0) / 1024)} KB)`);
  console.log("Keep APP_SECRET in a password manager: phone numbers in it can't be read without it.");
}
