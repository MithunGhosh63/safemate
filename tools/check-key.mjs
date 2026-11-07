// npm run check-key
// Which key was the database made with? Prints only fingerprints (never the key itself), and says
// in plain words what to do. Used when the server stops with "APP_SECRET does not match".
import { createHmac, hkdfSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

const DEV_DEFAULT = "dev-only-secret-do-not-use-in-production-0000";
const DEFAULT_DB = "postgres://safemate:safemate_dev@127.0.0.1:5432/safemate";
const id = (s) =>
  createHmac("sha256", Buffer.from(hkdfSync("sha256", Buffer.from(s, "utf8"), "safemate", "key-id-v1", 32)))
    .update("safemate")
    .digest()
    .subarray(0, 8)
    .toString("hex");

// What .env itself says (a value set in this terminal would win over it).
const fileValue = (name) => {
  if (!existsSync(".env")) return undefined;
  const line = readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line === undefined
    ? undefined
    : line
        .slice(name.length + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
};

const secret = process.env.APP_SECRET || "";
const old = process.env.APP_SECRET_OLD || "";
const used = secret || DEV_DEFAULT;
console.log(`node ${process.version}`);
console.log(`.env found: ${existsSync(".env") ? "yes" : "NO"}`);
console.log(`APP_SECRET: ${secret ? `${secret.length} characters` : "not set (the development default is used)"}`);
if (secret && fileValue("APP_SECRET") !== undefined && fileValue("APP_SECRET") !== secret) {
  console.log("NOTE: APP_SECRET is also set in this terminal and wins over .env. Open a new terminal.");
}
console.log(`fingerprint of the key in use:       ${id(used)}`);
console.log(`fingerprint of the development key:  ${id(DEV_DEFAULT)}`);
if (old) console.log(`fingerprint of APP_SECRET_OLD:       ${id(old)}`);

const db = new pg.Client({ connectionString: process.env.DATABASE_URL || DEFAULT_DB });
let stored;
try {
  await db.connect();
  stored = (await db.query("SELECT value FROM app_meta WHERE key = 'key_id'")).rows[0]?.value ?? null;
} catch (e) {
  console.log(`\nCan't read the database: ${e.message}`);
  console.log("Is PostgreSQL running? Then try again.");
  process.exit(1);
} finally {
  await db.end().catch(() => {});
}
console.log(`fingerprint the database was made with: ${stored ?? "(none yet)"}\n`);

if (!stored || stored === id(used)) {
  console.log("OK: the key matches the database. The server should start.");
} else if (old && stored === id(old)) {
  console.log("OK: APP_SECRET_OLD matches. At the next start the server moves everything to the new APP_SECRET.");
} else if (secret && stored === id(DEV_DEFAULT)) {
  console.log("The database was made while the server ran WITHOUT your APP_SECRET (the development key).");
  console.log("Fix, nothing is lost: add this line to .env, then run npm run tunnel:");
  console.log(`\n  APP_SECRET_OLD=${DEV_DEFAULT}\n`);
  console.log("The server moves all data to your APP_SECRET at start. After that you can delete the line.");
} else {
  console.log("The database was made with a different key than the one in .env, and it is not the development key.");
  console.log("Don't change anything yet: send this output (it has no secrets in it).");
}
