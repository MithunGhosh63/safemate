import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createCtx } from "./ctx.ts";
import { migrationHooks } from "./db/data-migrations.ts";
import { ensureKeys } from "./db/keys.ts";
import { migrate } from "./db/migrator.ts";
import { Keys } from "./lib/crypto.ts";
import { createPool } from "./db/pool.ts";
import { ensureBackupScheduled, ensureCleanupScheduled, registerBackupJob, setupJobs } from "./worker.ts";
import { useNameKeys } from "./lib/names.ts";

const config = loadConfig();
const db = createPool(config.databaseUrl);

// Names are opened by the database client from the first query on (lib/names.ts).
useNameKeys(new Keys(config.appSecret, config.appSecretOld));
const applied = await migrate(db, { hooks: migrationHooks(new Keys(config.appSecret)) });
if (applied.length) console.log(`[db] applied migrations: ${applied.join(", ")}`);
// Stops here if APP_SECRET is wrong; moves the data if it changed and APP_SECRET_OLD is given.
try {
  await ensureKeys(db, new Keys(config.appSecret, config.appSecretOld));
} catch (err) {
  console.error(`[keys] ${(err as Error).message}`);
  await db.end();
  process.exit(1);
}

const ctx = createCtx(config, db, (msg) => console.log(`[safemate] ${msg}`));
if (!ctx.push.enabled) console.log("[push] VAPID keys not set: notifications to contacts are disabled.");

const app = await buildApp(ctx);
await ctx.realtime.start();
setupJobs(ctx);
registerBackupJob(ctx);
await ensureCleanupScheduled(ctx);
await ensureBackupScheduled(ctx);
if (ctx.config.backup.dir) console.log(`[backup] daily into ${ctx.config.backup.dir} (kept ${ctx.config.backup.keepDays} days)`);
ctx.jobs.start();

await app.listen({ port: config.port, host: config.host });

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[safemate] ${signal} received, shutting down`);
  ctx.jobs.stop();
  await app.close().catch(() => {});
  await ctx.realtime.stop();
  await db.end().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
