// npm run check-key            which key was the database made with, and what to do
// npm run check-key -- --fix   put back a key that one slip of the keyboard changed (.env is copied first)
// Prints only fingerprints, never the key itself. Used when the server stops with "APP_SECRET does not match".
import { createHmac, hkdfSync } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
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
  // One slip while editing .env: a character added, removed, changed, or two swapped. Try them all.
  const typo = secret ? findTypo(secret, stored) : null;
  if (!typo) {
    console.log("The database was made with a different key than the one in .env, and it is not the development key.");
    console.log("Don't change anything yet: send this output (it has no secrets in it).");
    process.exit(1);
  }
  console.log(`Found it: the key in .env has ${typo.what} at character ${typo.at}. The right key is one change away.`);
  if (!process.argv.includes("--fix")) {
    console.log("\nTo put it right (your .env is copied to .env.backup first):\n\n  npm run check-key -- --fix\n");
    process.exit(0);
  }
  if (fileValue("APP_SECRET") !== secret) {
    console.log("APP_SECRET doesn't come from .env (it is set in this terminal). Open a new terminal and try again.");
    process.exit(1);
  }
  const text = readFileSync(".env", "utf8");
  const fixed = text.replace(/^APP_SECRET=.*$/m, (line) => line.replace(secret, typo.key));
  if (fixed === text) {
    console.log("Couldn't change the APP_SECRET line in .env. Nothing was changed.");
    process.exit(1);
  }
  copyFileSync(".env", ".env.backup");
  writeFileSync(".env", fixed);
  console.log("Fixed: .env now has the key the database was made with (the old file is in .env.backup).");
  console.log("Start the server again: npm run tunnel");
}

function findTypo(s, target) {
  const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const hit = (key, what, at) => (id(key) === target ? { key, what, at } : null);
  for (let i = 0; i < s.length; i++) {
    const r = hit(s.slice(0, i) + s.slice(i + 1), "one extra character", i + 1);
    if (r) return r;
  }
  for (let i = 0; i + 1 < s.length; i++) {
    const r = hit(s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2), "two characters swapped", i + 1);
    if (r) return r;
  }
  for (let i = 0; i < s.length; i++) {
    for (const c of ABC) {
      if (c === s[i]) continue;
      const r = hit(s.slice(0, i) + c + s.slice(i + 1), "one changed character", i + 1);
      if (r) return r;
    }
  }
  for (let i = 0; i <= s.length; i++) {
    for (const c of ABC) {
      const r = hit(s.slice(0, i) + c + s.slice(i), "one missing character", i + 1);
      if (r) return r;
    }
  }
  return null;
}
