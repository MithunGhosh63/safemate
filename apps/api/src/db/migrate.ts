import { loadConfig } from "../config.ts";
import { createPool } from "./pool.ts";
import { Keys } from "../lib/crypto.ts";
import { migrationHooks } from "./data-migrations.ts";
import { migrate } from "./migrator.ts";

const config = loadConfig();
const db = createPool(config.databaseUrl);
try {
  const applied = await migrate(db, { hooks: migrationHooks(new Keys(config.appSecret)) });
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await db.end();
}
