// Starts the API and the web app together, on Windows, macOS and Linux (npm run dev).
import { spawn } from "node:child_process";

// Children stop by themselves if this launcher disappears (see dev-watchdog.mjs).
const watchdog = new URL("./dev-watchdog.mjs", import.meta.url).href;
const env = {
  ...process.env,
  SAFEMATE_DEV_PID: String(process.pid),
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${watchdog}`.trim(),
};

const procs = [
  ["api", ["run", "dev", "-w", "@safemate/api"]],
  ["web", ["run", "dev", "-w", "@safemate/web"]],
].map(([name, args]) => {
  const p = spawn("npm", args, { stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", env });
  const prefix = (chunk) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => `[${name}] ${l}`)
      .join("\n") + "\n";
  p.stdout.on("data", (c) => process.stdout.write(prefix(c)));
  p.stderr.on("data", (c) => process.stderr.write(prefix(c)));
  p.on("exit", (code) => {
    console.log(`[${name}] stopped (${code ?? "signal"})`);
    stopAll();
  });
  return p;
});

let stopping = false;
function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill();
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
