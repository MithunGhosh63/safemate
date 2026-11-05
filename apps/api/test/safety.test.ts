import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tileImgSrc } from "../src/config.ts";
import { Client, DeviceClient, json, registerUser, runDueJobs, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const settle = () => new Promise((r) => setTimeout(r, 100));
const PUSH_KEYS = {
  p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
  auth: "tBHItJI5svbpez7KI4CCXg",
};

/** Owner with three contacts (only the first is told at once); the first one has notifications on. */
async function ownerWithPeople(phone: string, name: string) {
  const owner = await registerUser(env.app, phone, name);
  await owner.patch("/api/me", { initialNotifyCount: 1, escalateAfterSec: 120 });
  const ids: string[] = [];
  for (const [i, n] of ["Rima", "Hasan", "Nadia"].entries()) {
    ids.push(json(await owner.post("/api/contacts", { name: n, phone: `01712${phone.slice(-4)}${i}0` })).contact.id);
  }
  const invite: string = json(await owner.get(`/api/contacts/${ids[0]}/invite`)).url;
  await new Client(env.app).post(`/api/invite/${invite.split("/c/")[1]}/push`, {
    endpoint: `https://push.example.com/${phone}`,
    keys: PUSH_KEYS,
  });
  const userId: string = json(await owner.get("/api/me")).me.id;
  return { owner, ids, userId };
}

const watchToken = (url: string) => url.split("/a/")[1]!;

describe("defaults", () => {
  it("uses English unless she picks Bangla", async () => {
    const c = new Client(env.app);
    const res = await c.post("/api/auth/register", { name: "Default Lang", phone: "01711300001", password: "correct horse 1" });
    expect(json(res).me.language).toBe("en");
  });

  it("serves public settings for the map without login", async () => {
    const res = await env.app.inject({ method: "GET", url: "/api/config" });
    expect(res.statusCode).toBe(200);
    expect(json(res).tileUrl).toContain("{z}/{x}/{y}");
    expect(res.headers["content-security-policy"]).toContain("https://*.tile.openstreetmap.org");
  });

  it("reports health, and fails it when alerts would stop spreading", async () => {
    const ok = await env.app.inject({ method: "GET", url: "/api/health" });
    expect(ok.statusCode).toBe(200);
    expect(json(ok)).toMatchObject({ ok: true, db: "ok", jobsLate: 0 });
    const late = await env.ctx.db.query<{ id: number }>(
      "INSERT INTO jobs(kind, run_at) VALUES ('escalate', now() - interval '5 minutes') RETURNING id",
    );
    const bad = await env.app.inject({ method: "GET", url: "/api/health" });
    expect(bad.statusCode).toBe(503);
    expect(json(bad).jobsLate).toBe(1);
    await env.ctx.db.query("DELETE FROM jobs WHERE id = $1", [late.rows[0]!.id]);
  });

  it("turns a tile URL into a valid CSP source", () => {
    expect(tileImgSrc("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png")).toBe("https://*.tile.openstreetmap.org");
    expect(tileImgSrc("https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=abc")).toBe("https://api.maptiler.com");
    expect(tileImgSrc("https://tiles{s}.example.com/{z}/{x}/{y}.png")).toBe("https://*.example.com");
    expect(() => tileImgSrc("ftp://x")).toThrow();
  });
});

describe("alert PIN", () => {
  let owner: Client;
  let rimaId: string;
  beforeAll(async () => {
    let ids: string[];
    ({ owner, ids } = await ownerWithPeople("01711310001", "Mou"));
    rimaId = ids[0]!;
  });

  it("needs the account password and two different PINs", async () => {
    expect((await owner.put("/api/me/pin", { password: "wrong pass 1", safePin: "1234", duressPin: "9876" })).statusCode).toBe(400);
    const same = await owner.put("/api/me/pin", { password: "correct horse 1", safePin: "1234", duressPin: "1234" });
    expect(same.statusCode).toBe(400);
    expect(json(same).fields.duressPin).toBe("pins_must_differ");
    expect((await owner.put("/api/me/pin", { password: "correct horse 1", safePin: "12", duressPin: "9876" })).statusCode).toBe(400);
    const ok = await owner.put("/api/me/pin", { password: "correct horse 1", safePin: "1234", duressPin: "9876" });
    expect(json(ok).me.pinSet).toBe(true);
  });

  it("will not end an alert without the PIN, or with a wrong one", async () => {
    const a = json(await owner.post("/api/alerts", { source: "app_button" })).alert;
    expect(json(await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" })).error).toBe("pin_required");
    const wrong = await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", pin: "0000" });
    expect(wrong.statusCode).toBe(403);
    expect(json(await owner.get("/api/alerts/active")).alert.id).toBe(a.id);

    const ok = json(await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", pin: "1234" }));
    expect(ok.alert.status).toBe("resolved");
    expect(ok.silent).toBeUndefined();
  });

  it("accepts the account password when she forgot the PIN, but asks her people to check on her", async () => {
    const a = json(await owner.post("/api/alerts", { source: "app_button" })).alert;
    const token = watchToken(a.contacts.find((c: { name: string }) => c.name === "Rima").watchUrl);
    await settle();
    env.ctx.push.sent.length = 0;
    const res = json(await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "false_alarm", password: "correct horse 1" }));
    expect(res.alert.status).toBe("resolved");
    // Her phone: exactly like ending with the PIN.
    expect(JSON.stringify(res)).not.toMatch(/password/i);
    await settle();
    const push = env.ctx.push.sent.find((s) => s.target === `contact:${rimaId}`);
    expect(push?.msg.title).toContain("ended with her password");
    expect(push?.msg.body).toContain("call her");
    const view = json(await new Client(env.app).get(`/api/watch/${token}`)).view;
    expect(view.status).toBe("resolved");
    expect(view.endedByPassword).toBe(true);
  });

  it("with the PIN, her people just hear she is safe", async () => {
    const a = json(await owner.post("/api/alerts", { source: "app_button" })).alert;
    const token = watchToken(a.contacts.find((c: { name: string }) => c.name === "Rima").watchUrl);
    await settle();
    env.ctx.push.sent.length = 0;
    await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", pin: "1234" });
    await settle();
    expect(env.ctx.push.sent.find((s) => s.target === `contact:${rimaId}`)?.msg.title).toContain("is safe now");
    expect(json(await new Client(env.app).get(`/api/watch/${token}`)).view.endedByPassword).toBe(false);
  });

  it("can be turned off with the password", async () => {
    expect((await owner.del("/api/me/pin", { password: "nope nope 1" })).statusCode).toBe(400);
    expect(json(await owner.del("/api/me/pin", { password: "correct horse 1" })).me.pinSet).toBe(false);
  });
});

describe("duress PIN", () => {
  let owner: Client;
  let ids: string[];
  let userId: string;
  let alertId: string;
  let rimaToken: string;

  beforeAll(async () => {
    ({ owner, ids, userId } = await ownerWithPeople("01711320001", "Tania"));
    await owner.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });
  });

  it("looks exactly like 'I'm safe' on her phone", async () => {
    const start = json(
      await owner.post("/api/alerts", { source: "app_button", location: { lat: 23.81, lng: 90.42, accuracy: 10 } }),
    ).alert;
    alertId = start.id;
    rimaToken = watchToken(start.contacts.find((c: { name: string }) => c.name === "Rima").watchUrl);
    env.ctx.push.sent.length = 0;

    const res = json(await owner.post(`/api/alerts/${alertId}/resolve`, { reason: "safe", pin: "1357" }));
    expect(res.alert.status).toBe("resolved");
    expect(res.alert.resolveReason).toBe("safe");
    expect(res.alert.events.map((e: { type: string }) => e.type)).not.toContain("duress");
    expect(res.alert.contacts.every((c: { watchUrl: string | null }) => c.watchUrl === null)).toBe(true);

    // Her app: no active alert, history says it ended.
    expect(json(await owner.get("/api/alerts/active")).alert).toBeNull();
    const list = json(await owner.get("/api/alerts")).alerts;
    expect(list.find((a: { id: string }) => a.id === alertId).status).toBe("resolved");
  });

  it("keeps going for her contacts, warns everyone at once and hides nothing from them", async () => {
    await settle();
    const row = (await env.ctx.db.query("SELECT status, duress_at FROM alerts WHERE id = $1", [alertId])).rows[0];
    expect(row.status).toBe("active");
    expect(row.duress_at).not.toBeNull();

    const notified = await env.ctx.db.query(
      "SELECT count(*)::int AS n FROM alert_contacts WHERE alert_id = $1 AND notified_at IS NOT NULL",
      [alertId],
    );
    expect(notified.rows[0].n).toBe(3);
    const push = env.ctx.push.sent.find((s) => s.target === `contact:${ids[0]}`);
    expect(push?.msg.title).toContain("may be forced");

    const view = json(await new Client(env.app).get(`/api/watch/${rimaToken}`)).view;
    expect(view.status).toBe("active");
    expect(view.duress).toBe(true);
    expect(view.lastLocation).not.toBeNull();
  });

  it("still takes her location quietly, but her own screens never show it", async () => {
    const res = await owner.post(`/api/alerts/${alertId}/locations`, { locations: [{ lat: 23.9, lng: 90.5 }], battery: 60 });
    expect(res.statusCode).toBe(200);
    const mine = json(await owner.get(`/api/alerts/${alertId}`)).alert;
    expect(mine.locations.some((p: { lat: number }) => p.lat === 23.9)).toBe(false);
    const theirs = json(await new Client(env.app).get(`/api/watch/${rimaToken}`)).view;
    expect(theirs.lastLocation.lat).toBe(23.9);
  });

  it("sends nothing to her phone when someone says they are coming", async () => {
    env.ctx.push.sent.length = 0;
    await new Client(env.app).post(`/api/watch/${rimaToken}/ack`, { type: "coming" });
    await settle();
    expect(env.ctx.push.sent.some((s) => s.target === `user:${userId}`)).toBe(false);
    expect(
      json(await owner.get(`/api/alerts/${alertId}`)).alert.contacts.find((c: { name: string }) => c.name === "Rima").ackType,
    ).toBeNull();
  });

  it("stays hidden when the device triggers again", async () => {
    const creds = json(await owner.post("/api/devices", { name: "Guard" }));
    const dev = new DeviceClient(env.app, creds.deviceId, creds.deviceSecret);
    const r = json(await dev.post("/alerts", { trigger: "motion", clientRef: "duress-1" }));
    expect(r.alertId).toBe(alertId);
    expect(json(await owner.get("/api/alerts/active")).alert).toBeNull();
  });

  it("tells her app about the silent alert, so sharing resumes after a reload", async () => {
    expect(json(await owner.get("/api/alerts/silent"))).toEqual({ id: alertId });
    const other = await registerUser(env.app, "01711320099", "Other");
    expect(json(await other.get("/api/alerts/silent"))).toEqual({ id: null });
    expect((await new Client(env.app).get("/api/alerts/silent")).statusCode).toBe(401);
  });

  it("'end silent alert' answers the same either way; only the real PIN ends it", async () => {
    const forced = json(await owner.post("/api/alerts/silent/end", { pin: "1357" }));
    expect(forced).toEqual({ ok: true });
    expect((await env.ctx.db.query("SELECT status FROM alerts WHERE id = $1", [alertId])).rows[0].status).not.toBe("resolved");

    const real = json(await owner.post("/api/alerts/silent/end", { pin: "2468" }));
    expect(real).toEqual({ ok: true });
    const done = json(await owner.get(`/api/alerts/${alertId}`)).alert;
    expect(done.status).toBe("resolved");
    // Once over, her history tells the full story.
    expect(done.events.map((e: { type: string }) => e.type)).toContain("duress");

    expect(json(await owner.get("/api/alerts/silent"))).toEqual({ id: null });

    // Nothing running: same answer.
    expect(json(await owner.post("/api/alerts/silent/end", { pin: "2468" }))).toEqual({ ok: true });
    expect((await owner.post("/api/alerts/silent/end", { pin: "1111" })).statusCode).toBe(403);
  });

  it("does not escalate test alerts after the duress PIN", async () => {
    const t = json(await owner.post("/api/alerts", { source: "app_test" })).alert;
    await owner.post(`/api/alerts/${t.id}/resolve`, { reason: "safe", pin: "1357" });
    expect(await runDueJobs(env)).toBeGreaterThanOrEqual(0);
    const jobs = await env.ctx.db.query("SELECT count(*)::int AS n FROM jobs WHERE kind = 'escalate' AND payload->>'alertId' = $1", [
      t.id,
    ]);
    expect(jobs.rows[0].n).toBe(0);
    await owner.post("/api/alerts/silent/end", { pin: "2468" });
  });
});

describe("battery and SMS from her phone", () => {
  it("warns contacts once when her battery runs low", async () => {
    const { owner, ids } = await ownerWithPeople("01711330001", "Lamia");
    const a = json(await owner.post("/api/alerts", { source: "app_button", battery: 40 })).alert;
    env.ctx.push.sent.length = 0;

    await owner.post(`/api/alerts/${a.id}/locations`, { locations: [{ lat: 23.7, lng: 90.4 }], battery: 12 });
    await owner.post(`/api/alerts/${a.id}/locations`, { locations: [{ lat: 23.7, lng: 90.4 }], battery: 9 });
    await settle();
    const warnings = env.ctx.push.sent.filter((s) => s.target === `contact:${ids[0]}` && s.msg.title.includes("battery"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.msg.title).toContain("12%");

    const detail = json(await owner.get(`/api/alerts/${a.id}`)).alert;
    expect(detail.batteryPct).toBe(9);
    expect(detail.events.filter((e: { type: string }) => e.type === "battery_low")).toHaveLength(1);
    await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
  });

  it("records the people she texted from her phone, and gives her their links only while open", async () => {
    const { owner } = await ownerWithPeople("01711340001", "Puja");
    const a = json(await owner.post("/api/alerts", { source: "app_button" })).alert;
    const rima = a.contacts.find((c: { name: string }) => c.name === "Rima");
    expect(rima.phone).toMatch(/^\+8801/);
    expect(rima.watchUrl).toContain("https://safemate.test/a/");
    expect(rima.smsAt).toBeNull();
    const nadia = a.contacts.find((c: { name: string }) => c.name === "Nadia");
    expect(nadia.watchUrl).toBeNull(); // not told yet

    // An SMS also counts as telling someone: Nadia is now reached too.
    await owner.post(`/api/alerts/${a.id}/sms-opened`, { contactIds: [rima.contactId, nadia.contactId] });
    const after = json(await owner.get(`/api/alerts/${a.id}`)).alert;
    expect(after.contacts.find((c: { name: string }) => c.name === "Rima").smsAt).not.toBeNull();
    expect(after.contacts.find((c: { name: string }) => c.name === "Nadia").notifiedAt).not.toBeNull();
    expect(after.events.map((e: { type: string }) => e.type)).toContain("sms_from_phone");

    const other = await registerUser(env.app, "01711340099");
    expect((await other.post(`/api/alerts/${a.id}/sms-opened`, { contactIds: [rima.contactId] })).statusCode).toBe(404);

    const closed = json(await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" })).alert;
    expect(closed.contacts.every((c: { watchUrl: string | null }) => c.watchUrl === null)).toBe(true);
  });
});

describe("requests exactly as the ESP32 firmware sends them", () => {
  it("accepts an empty POST body with or without a JSON content type", async () => {
    const { owner } = await ownerWithPeople("01711360001", "Joya");
    const creds = json(await owner.post("/api/devices", { name: "Guard" }));
    const a = json(
      await new DeviceClient(env.app, creds.deviceId, creds.deviceSecret).post("/alerts", { trigger: "button", clientRef: "fw-1" }),
    );
    const { signDeviceRequest } = await import("../src/services/devices.ts");
    for (const contentType of [undefined, "application/json"]) {
      const url = `/api/device/v1/alerts/${a.alertId}/duress`;
      const res = await env.app.inject({
        method: "POST",
        url,
        headers: {
          ...signDeviceRequest(creds.deviceSecret, "POST", url, ""),
          "x-sm-device": creds.deviceId,
          ...(contentType ? { "content-type": contentType } : {}),
        },
        payload: "",
      });
      expect(res.statusCode).toBe(200);
      expect(json(res).duress).toBe(true);
    }
    await owner.post("/api/alerts/silent/end", { password: "correct horse 1" });
  });
});

describe("secret cancel on the Guard", () => {
  it("looks cancelled, warns everyone by SMS and push, and needs the password to really end", async () => {
    const { owner, ids } = await ownerWithPeople("01711350001", "Rupa");
    const creds = json(await owner.post("/api/devices", { name: "Guard" }));
    const dev = new DeviceClient(env.app, creds.deviceId, creds.deviceSecret);

    const a = json(await dev.post("/alerts", { trigger: "button", clientRef: "secret-1", location: { lat: 23.8, lng: 90.4 } }));
    expect(a.duress).toBe(false);
    expect(a.smsTargets.map((t: { name: string }) => t.name)).toEqual(["Rima"]);
    await dev.post(`/alerts/${a.alertId}/sms-sent`, { phones: [a.smsTargets[0].phone] });
    await new Client(env.app).post(`/api/watch/${watchToken(a.smsTargets[0].url)}/ack`, { type: "coming" });

    env.ctx.push.sent.length = 0;
    const st = json(await dev.post(`/alerts/${a.alertId}/duress`));
    expect(st.status).not.toBe("resolved");
    expect(st.duress).toBe(true);
    // Everyone gets the warning SMS, including Rima who already had the first SMS and is coming.
    expect(st.smsTargets.map((t: { name: string }) => t.name).sort()).toEqual(["Hasan", "Nadia", "Rima"]);
    await settle();
    expect(env.ctx.push.sent.find((s) => s.target === `contact:${ids[0]}`)?.msg.title).toContain("may be forced");

    const after = json(
      await dev.post(`/alerts/${a.alertId}/sms-sent`, { phones: st.smsTargets.map((t: { phone: string }) => t.phone) }),
    );
    expect(after.smsTargets).toEqual([]);

    // Her phone: nothing running.
    expect(json(await owner.get("/api/alerts/active")).alert).toBeNull();

    // No PIN set: ending the silent alert needs the account password, never nothing.
    expect(json(await owner.post("/api/alerts/silent/end", {})).error).toBe("password_required");
    expect((await owner.post("/api/alerts/silent/end", { pin: "1234" })).statusCode).toBe(400);
    expect((await owner.post("/api/alerts/silent/end", { password: "wrong pass 9" })).statusCode).toBe(403);
    expect(json(await dev.get(`/alerts/${a.alertId}`)).status).not.toBe("resolved");
    expect(json(await owner.post("/api/alerts/silent/end", { password: "correct horse 1" }))).toEqual({ ok: true });
    const done = json(await dev.get(`/alerts/${a.alertId}`));
    expect(done.status).toBe("resolved");
    expect(done.duress).toBe(false);
  });
});

describe("name for SMS", () => {
  it("is optional, English letters only, and reaches the device", async () => {
    const owner = await registerUser(env.app, "01711370001", "ফারহা ইসলাম");
    const creds = json(await owner.post("/api/devices", { name: "Guard" }));
    const dev = new DeviceClient(env.app, creds.deviceId, creds.deviceSecret);
    expect(json(await owner.get("/api/me")).me.smsName).toBeNull();
    // A Bangla name can't travel in a plain SMS: the device gets nothing and uses a neutral label.
    expect(json(await dev.post("/heartbeat", {})).smsName).toBe("");

    const bad = await owner.patch("/api/me", { smsName: "ফারহা" });
    expect(bad.statusCode).toBe(400);
    expect(json(bad).fields.smsName).toBe("sms_name_letters");
    expect((await owner.patch("/api/me", { smsName: "Farha 😊" })).statusCode).toBe(400);
    expect((await owner.patch("/api/me", { smsName: "A".repeat(25) })).statusCode).toBe(400);

    expect(json(await owner.patch("/api/me", { smsName: "  Farha Islam " })).me.smsName).toBe("Farha Islam");
    expect(json(await dev.post("/heartbeat", {})).smsName).toBe("Farha Islam");
    // Other settings leave it alone; "" clears it.
    expect(json(await owner.patch("/api/me", { escalateAfterSec: 60 })).me.smsName).toBe("Farha Islam");
    expect(json(await owner.patch("/api/me", { smsName: "" })).me.smsName).toBeNull();

    // An English name is used as it is (shortened at a word to fit).
    await owner.patch("/api/me", { name: "Farha Islam Chowdhury Rahman" });
    expect(json(await dev.post("/heartbeat", {})).smsName).toBe("Farha Islam Chowdhury");
  });
});
