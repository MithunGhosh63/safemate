// npm run tunnel: puts SafeMate online from this computer, for free, so phones can open it.
//
// Builds the app, starts a Cloudflare quick tunnel (cloudflared) and the server, and gives the
// server the tunnel's https link (PUBLIC_URL): no editing .env. Then it keeps both alive:
//  - the server stops: it is started again;
//  - the link stops answering for ~90 s (for example after the laptop slept): a new tunnel is
//    started, the server gets the new link, and the new link is shown.
// Options: --no-build (use the last build). SAFEMATE_TUNNEL_BIN: full path to cloudflared if it
// isn't found. Stop with Ctrl+C.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envText = (() => {
  try {
    return readFileSync(path.join(root, ".env"), "utf8");
  } catch {
    return "";
  }
})();
const fromEnvFile = (key) => envText.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim();

const PORT = process.env.PORT || fromEnvFile("PORT") || "8080";
const BIN = process.env.SAFEMATE_TUNNEL_BIN || "cloudflared";
const CHECK_MS = Number(process.env.SAFEMATE_TUNNEL_CHECK_MS) || 30_000; // shorter only in tests
const FAILS_BEFORE_NEW_TUNNEL = 3;
// The quick-tunnel link cloudflared prints; 127.0.0.1 is only for the test stand-in.
const LINK_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com|http:\/\/127\.0\.0\.1:\d+/;

const say = (tag, msg) => console.log(`[${tag}] ${msg}`);
const banner = (lines) => {
  const bar = "=".repeat(Math.max(...lines.map((l) => l.length)) + 4);
  console.log(`\n${bar}\n${lines.map((l) => `  ${l}`).join("\n")}\n${bar}\n`);
};

// ---- build -----------------------------------------------------------------
if (!process.argv.includes("--no-build")) {
  say("tunnel", "Building the app (so the phone gets your latest code)...");
  const r = spawnSync("npm", ["run", "build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) {
    say("tunnel", "The build failed: see the messages above.");
    process.exit(1);
  }
} else if (!existsSync(path.join(root, "apps/api/dist/server.js")) || !existsSync(path.join(root, "apps/web/dist/index.html"))) {
  say("tunnel", "No build found: run without --no-build once.");
  process.exit(1);
}

let link = null;
let linkAt = 0;
let shownLinks = 0;
let tunnel = null;
let server = null;
let serverLink = null;
let stopping = false;
let tunnelFails = 0;
let serverFails = 0;

// ---- server ------------------------------------------------------------------
const QUIET = /incoming request|request completed/;
function startServer() {
  serverLink = link;
  const watchdog = new URL("./dev-watchdog.mjs", import.meta.url).href;
  server = spawn(process.execPath, ["--env-file-if-exists=../../.env", "dist/server.js"], {
    cwd: path.join(root, "apps/api"),
    env: {
      ...process.env,
      PORT,
      PUBLIC_URL: link,
      WEB_DIST: process.env.WEB_DIST || fromEnvFile("WEB_DIST") || "../web/dist",
      // the server stops by itself if this window is closed
      SAFEMATE_DEV_PID: String(process.pid),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${watchdog}`.trim(),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const me = server;
  const out = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) if (line && !QUIET.test(line)) say("api", line);
  };
  me.stdout.on("data", out);
  me.stderr.on("data", out);
  me.on("exit", (code) => {
    if (server !== me || stopping) return;
    server = null;
    say("api", `stopped (${code ?? "signal"}); starting again in 3 s`);
    setTimeout(() => !stopping && !server && link && startServer(), 3000);
  });
}

function restartServer() {
  const old = server;
  server = null;
  if (!old) return startServer();
  old.once("exit", () => !stopping && startServer());
  old.kill();
}

// ---- tunnel ------------------------------------------------------------------
function startTunnel() {
  link = null;
  tunnelFails = 0;
  const me = spawn(BIN, ["tunnel", "--no-autoupdate", "--url", `http://localhost:${PORT}`], { stdio: ["ignore", "pipe", "pipe"] });
  tunnel = me;
  me.on("error", (err) => {
    if (err.code === "ENOENT") {
      say("tunnel", "cloudflared was not found. Install it with:");
      say("tunnel", "  winget install --id Cloudflare.cloudflared");
      say("tunnel", "then open a new terminal and run npm run tunnel again (or set SAFEMATE_TUNNEL_BIN to its full path).");
      shutdown(1);
    } else say("tunnel", `could not start: ${err.message}`);
  });
  const read = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      const m = !link && line.match(LINK_RE);
      if (m) onLink(m[0]);
      else if (/\bERR\b|error/i.test(line) && !/context canceled/.test(line)) say("tunnel", line.trim());
    }
  };
  me.stdout.on("data", read);
  me.stderr.on("data", read);
  me.on("exit", (code) => {
    if (tunnel !== me || stopping) return;
    tunnel = null;
    say("tunnel", `cloudflared stopped (${code ?? "signal"}); starting a new tunnel in 3 s`);
    setTimeout(() => !stopping && !tunnel && startTunnel(), 3000);
  });
}

function onLink(url) {
  link = url;
  linkAt = Date.now();
  shownLinks++;
  banner([
    `SafeMate is online: ${url}`,
    "Open this link on your phone. Keep this window open.",
    ...(shownLinks > 1
      ? ["The link changed: links sent before (invites, trips, alerts) no longer open.", "Send new ones from the app."]
      : []),
  ]);
  if (!server) startServer();
  else if (serverLink !== url) {
    say("tunnel", "giving the server the new link");
    restartServer();
  }
}

function newTunnel() {
  const old = tunnel;
  tunnel = null;
  if (old) {
    old.once("exit", () => !stopping && startTunnel());
    old.kill();
  } else startTunnel();
}

// ---- keep alive ----------------------------------------------------------------
// Any answer from our server (200, or 503 when the database is down) means the link works.
const answers = (url) =>
  fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10_000) }).then(
    (r) => r.status === 200 || r.status === 503,
    () => false,
  );

setInterval(async () => {
  if (stopping || !link || !server) return;
  if (Date.now() - linkAt < 20_000) return; // a brand-new link needs a few seconds to work
  const [local, remote] = await Promise.all([answers(`http://127.0.0.1:${PORT}`), answers(link)]);
  serverFails = local ? 0 : serverFails + 1;
  tunnelFails = remote || !local ? 0 : tunnelFails + 1;
  if (serverFails >= FAILS_BEFORE_NEW_TUNNEL) {
    serverFails = 0;
    say("tunnel", "the server stopped answering: starting it again");
    restartServer();
  } else if (tunnelFails >= FAILS_BEFORE_NEW_TUNNEL) {
    say("tunnel", "the link stopped answering (did the computer sleep?): starting a new tunnel");
    newTunnel();
  }
}, CHECK_MS).unref();

// ---- stop ----------------------------------------------------------------------
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  tunnel?.kill();
  server?.kill();
  setTimeout(() => process.exit(code), 800);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

startTunnel();
setInterval(() => {}, 1 << 30); // keep running
