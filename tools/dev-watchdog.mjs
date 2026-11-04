// Loaded into every Node process that `npm run dev` starts (through NODE_OPTIONS).
// On Windows, Ctrl+C in Git Bash can end tools/dev.mjs without ending what it started, and the
// leftovers keep the ports busy ("EADDRINUSE" on the next run). Each of them checks once a second
// that the launcher is still there, and exits when it is gone.
const launcher = Number(process.env.SAFEMATE_DEV_PID);
if (launcher && launcher !== process.pid) {
  setInterval(() => {
    try {
      process.kill(launcher, 0); // signal 0: only asks whether the process exists
    } catch {
      process.exit(0);
    }
  }, 1000).unref();
}
