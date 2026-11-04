/**
 * SafeMate Guard simulator — behaves like the ESP32 firmware so the app can be tested
 * before the hardware exists, and so the firmware team has a working reference.
 *
 *   npm run sim -- --id <deviceId> --secret <deviceSecret> heartbeat
 *   npm run sim -- --id <deviceId> --secret <deviceSecret> alert --trigger button --resolve-after 120
 *   npm run sim -- --id <deviceId> --secret <deviceSecret> alert --duress-after 20 --stop-after 60
 *   npm run sim -- --id <deviceId> --secret <deviceSecret> sms-ack <alertId> 01711000011
 *
 * Or set SM_DEVICE_ID, SM_DEVICE_SECRET and SM_API (default http://localhost:8080/api/device/v1).
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

const args = process.argv.slice(2);
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1]) {
    const v = args[i + 1]!;
    args.splice(i, 2);
    return v;
  }
  return fallback;
};

const API = (opt("api", process.env.SM_API) ?? "http://localhost:8080/api/device/v1").replace(/\/$/, "");
const DEVICE_ID = opt("id", process.env.SM_DEVICE_ID);
const SECRET = opt("secret", process.env.SM_DEVICE_SECRET);
const trigger = opt("trigger", "button")!;
const resolveAfter = Number(opt("resolve-after", "0"));
/** secret cancel pattern (tap, tap, hold 5 s) after this many seconds */
const duressAfter = Number(opt("duress-after", "0"));
/** stop the simulator after this many seconds (the alert itself keeps going on the server) */
const stopAfter = Number(opt("stop-after", "0"));
let lat = Number(opt("lat", "23.8151"));
let lng = Number(opt("lng", "90.4255"));
let battery = 92;
const [command = "help", ...rest] = args;

if (!DEVICE_ID || !SECRET) {
  console.error("Missing --id and --secret (or SM_DEVICE_ID / SM_DEVICE_SECRET). Create a device in the app first.");
  process.exit(1);
}

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** Exactly what the firmware must do: see docs/DEVICE_API.md */
async function call(method: "GET" | "POST", path: string, body?: unknown) {
  const url = new URL(API + path);
  const signedPath = url.pathname + url.search; // e.g. /api/device/v1/alerts
  const text = body === undefined ? "" : JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(12).toString("base64url");
  const canonical = `${method}\n${signedPath}\n${ts}\n${nonce}\n${sha256Hex(text)}`;
  const signature = createHmac("sha256", SECRET!).update(canonical).digest("hex");
  const res = await fetch(url, {
    method,
    headers: {
      "X-SM-Device": DEVICE_ID!,
      "X-SM-Timestamp": ts,
      "X-SM-Nonce": nonce,
      "X-SM-Signature": signature,
      ...(text ? { "Content-Type": "application/json" } : {}),
    },
    body: text || undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const log = (icon: string, msg: string) => console.log(`${new Date().toLocaleTimeString()}  ${icon}  ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function smsText(owner: string, url: string | null) {
  const map = `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
  // GSM-7 characters only, so one SMS holds 160 characters (Bangla would cut that to 70).
  return `SafeMate SOS: ${owner} needs help. Map: ${map}${url ? ` Live: ${url}` : ""} Reply OK if you are coming.`;
}

/** Sent after the secret cancel pattern: she may be forced, so nobody should ring her phone. */
function duressText(owner: string, url: string | null) {
  const map = `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
  return `SafeMate WARNING: ${owner} was forced to cancel, may be in danger. Do NOT call her. Go to her or call 999. Map: ${map}${url ? ` Live: ${url}` : ""}`;
}

async function heartbeat() {
  const hb = await call("POST", "/heartbeat", { battery, firmware: "sim-0.1.0", rssi: -67 });
  log("💓", `heartbeat ok. Owner: ${hb.ownerName}. Contacts cached for offline SMS: ${hb.contacts.map((c: any) => c.name).join(", ") || "none"}`);
  return hb;
}

async function alert() {
  const hb = await heartbeat();
  const owner: string = hb.ownerName;
  const clientRef = `sim-${Date.now().toString(36)}`;
  log("🆘", `trigger: ${trigger}`);
  const a = await call("POST", "/alerts", {
    trigger,
    clientRef,
    battery,
    location: { lat, lng, accuracy: 8 },
  });
  log("📡", `alert ${a.created ? "created" : "joined"}: ${a.alertId}`);

  // Silent mode after the secret cancel: looks off (no vibration, no light), keeps working.
  let silent = false;
  const sent = new Set<string>();
  const sendSms = async (targets: { name: string; phone: string; url: string }[], duress: boolean) => {
    const key = (phone: string) => `${duress ? "duress:" : ""}${phone}`;
    const fresh = targets.filter((t) => !sent.has(key(t.phone)));
    if (!fresh.length) return;
    for (const t of fresh) {
      log("✉️ ", `SMS to ${t.name} ${t.phone}: "${duress ? duressText(owner, t.url) : smsText(owner, t.url)}"`);
      sent.add(key(t.phone));
    }
    await call("POST", `/alerts/${a.alertId}/sms-sent`, { phones: fresh.map((t) => t.phone) });
  };
  await sendSms(a.smsTargets, false);

  let told = false;
  const started = Date.now();
  let lastLoc = 0;
  for (;;) {
    await sleep(5000);
    let st: Record<string, any>;
    if (Date.now() - lastLoc > 10_000) {
      // walk a little, like a real person moving
      lat += (Math.random() - 0.3) * 0.0004;
      lng += (Math.random() - 0.3) * 0.0004;
      battery = Math.max(5, battery - 1);
      st = await call("POST", `/alerts/${a.alertId}/locations`, { locations: [{ lat, lng, accuracy: 9 }], battery });
      lastLoc = Date.now();
    } else {
      st = await call("GET", `/alerts/${a.alertId}`);
    }
    await sendSms(st.smsTargets ?? [], !!st.duress);
    if (st.duress && !silent) {
      silent = true; // the duress PIN may also have been used in the app
      log("🤫", "silent mode: looks cancelled, still sending location");
    }
    if (st.helpComing && !told) {
      told = true;
      // Never buzz in silent mode: someone may be holding her or the device.
      if (!silent) log("📳", `vibrate long-long: help is coming (${st.comingNames.join(", ")})`);
    }
    if (st.status === "resolved") {
      log("✅", "alert ended");
      return;
    }
    const elapsed = (Date.now() - started) / 1000;
    if (duressAfter && !silent && elapsed > duressAfter) {
      log("🔘", "tap, tap, hold cancel 5 s (secret cancel). Short buzz, light off: looks cancelled.");
      const r = await call("POST", `/alerts/${a.alertId}/duress`);
      silent = true;
      await sendSms(r.smsTargets ?? [], true);
    }
    if (resolveAfter && !silent && elapsed > resolveAfter) {
      await call("POST", `/alerts/${a.alertId}/resolve`, { reason: "safe" });
      log("✅", "held cancel 5 s: I'm safe");
      return;
    }
    if (stopAfter && elapsed > stopAfter) {
      log("⏹️ ", "simulator stopped (the alert keeps running on the server)");
      return;
    }
  }
}

try {
  switch (command) {
    case "heartbeat":
      await heartbeat();
      break;
    case "alert":
      await alert();
      break;
    case "resolve":
      await call("POST", `/alerts/${rest[0]}/resolve`, { reason: rest[1] ?? "safe" });
      log("✅", "resolved");
      break;
    case "duress": {
      const st = await call("POST", `/alerts/${rest[0]}/duress`);
      log("🤫", `secret cancel sent. SMS the warning to: ${st.smsTargets.map((x: any) => x.name).join(", ") || "nobody"}`);
      break;
    }
    case "sms-ack": {
      const st = await call("POST", `/alerts/${rest[0]}/sms-ack`, { fromPhone: rest[1] });
      log("📳", `reply OK recorded. Help coming: ${st.helpComing}`);
      break;
    }
    default:
      console.log(
        "Commands: heartbeat | alert [--trigger button|motion|test] [--resolve-after S] [--duress-after S] [--stop-after S]" +
          " | resolve <alertId> [safe|false_alarm] | duress <alertId> | sms-ack <alertId> <phone>",
      );
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
