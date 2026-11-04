import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, DeviceClient, json, registerUser, runDueJobs, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("accounts and security", () => {
  it("registers, normalises the phone and returns the profile", async () => {
    const c = new Client(env.app);
    const res = await c.post("/api/auth/register", { name: "Nadia", phone: "+880 1811-000002", password: "long enough pw", language: "bn" });
    expect(res.statusCode).toBe(201);
    expect(json(res).me.phone).toBe("+8801811000002");
    expect(res.headers["set-cookie"]).toMatch(/HttpOnly/i);
    const me = await c.get("/api/me");
    expect(json(me).me.name).toBe("Nadia");
  });

  it("rejects bad input with field errors", async () => {
    const c = new Client(env.app);
    const res = await c.post("/api/auth/register", { name: "", phone: "12345", password: "short" });
    expect(res.statusCode).toBe(400);
    const body = json(res);
    expect(body.error).toBe("validation_failed");
    expect(body.fields.phone).toBe("invalid_phone");
    expect(body.fields.password).toBe("password_too_short");
  });

  it("refuses a duplicate phone", async () => {
    await registerUser(env.app, "01911000003");
    const c = new Client(env.app);
    const res = await c.post("/api/auth/register", { name: "X", phone: "01911000003", password: "another pw 123" });
    expect(res.statusCode).toBe(409);
  });

  it("blocks writes without the CSRF header", async () => {
    const c = await registerUser(env.app, "01911000004");
    const res = await c.req("POST", "/api/contacts", { name: "A", phone: "01711999999" }, false);
    expect(res.statusCode).toBe(403);
    expect(json(res).error).toBe("csrf_header_missing");
  });

  it("requires login and locks out after repeated wrong passwords", async () => {
    await registerUser(env.app, "01911000005");
    const anon = new Client(env.app);
    expect((await anon.get("/api/contacts")).statusCode).toBe(401);
    for (let i = 0; i < 5; i++) {
      const r = await anon.post("/api/auth/login", { phone: "01911000005", password: "wrong password" });
      expect(r.statusCode).toBe(401);
    }
    const locked = await anon.post("/api/auth/login", { phone: "01911000005", password: "correct horse 1" });
    expect(locked.statusCode).toBe(429);
  });

  it("logs in and out", async () => {
    await registerUser(env.app, "01911000006");
    const c = new Client(env.app);
    expect((await c.post("/api/auth/login", { phone: "01911000006", password: "correct horse 1" })).statusCode).toBe(200);
    expect((await c.get("/api/me")).statusCode).toBe(200);
    await c.post("/api/auth/logout");
    expect((await c.get("/api/me")).statusCode).toBe(401);
  });

  it("rate-limits the login endpoint", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      const r = await env.app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { "x-safemate": "1", "x-test-ratelimit": "1", "content-type": "application/json" },
        payload: JSON.stringify({ phone: "01911000099", password: "whatever" }),
      });
      last = r.statusCode;
    }
    expect(last).toBe(429);
  });

  it("sets security headers", async () => {
    const res = await env.app.inject({ method: "GET", url: "/api/health" });
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});

describe("contacts", () => {
  it("adds, orders, edits and deletes contacts", async () => {
    const c = await registerUser(env.app, "01711000010");
    const a = json(await c.post("/api/contacts", { name: "Rima", phone: "01711000011", relation: "family" })).contact;
    const b = json(await c.post("/api/contacts", { name: "Hasan", phone: "01711000012", relation: "family" })).contact;
    expect(a.priority).toBe(1);
    expect(b.priority).toBe(2);
    expect((await c.post("/api/contacts", { name: "Dup", phone: "01711000011" })).statusCode).toBe(409);
    expect((await c.post("/api/contacts", { name: "Me", phone: "01711000010" })).statusCode).toBe(400);

    const ordered = json(await c.put("/api/contacts/order", { ids: [b.id, a.id] })).contacts;
    expect(ordered.map((x: { name: string }) => x.name)).toEqual(["Hasan", "Rima"]);

    const edited = json(await c.patch(`/api/contacts/${a.id}`, { name: "Rima Akter" })).contacts;
    expect(edited.find((x: { id: string }) => x.id === a.id).name).toBe("Rima Akter");

    const left = json(await c.del(`/api/contacts/${b.id}`)).contacts;
    expect(left).toHaveLength(1);
    expect(left[0].priority).toBe(1);
    expect((await c.del("/api/contacts/not-a-uuid")).statusCode).toBe(404);
  });

  it("does not let one user touch another user's contacts", async () => {
    const owner = await registerUser(env.app, "01711000020");
    const other = await registerUser(env.app, "01711000021");
    const a = json(await owner.post("/api/contacts", { name: "Rima", phone: "01711000022" })).contact;
    expect((await other.del(`/api/contacts/${a.id}`)).statusCode).toBe(404);
    expect((await other.get(`/api/contacts/${a.id}/invite`)).statusCode).toBe(404);
  });

  it("invite link lets a contact turn on notifications, and reset invalidates it", async () => {
    const owner = await registerUser(env.app, "01711000030", "Farha");
    const a = json(await owner.post("/api/contacts", { name: "Rima", phone: "01711000031" })).contact;
    const url: string = json(await owner.get(`/api/contacts/${a.id}/invite`)).url;
    const token = url.split("/c/")[1]!;
    const guest = new Client(env.app);
    const view = json(await guest.get(`/api/invite/${token}`)).invite;
    expect(view.ownerName).toBe("Farha");
    const sub = { endpoint: "https://push.example.com/abc", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };
    const after = json(await guest.post(`/api/invite/${token}/push`, sub)).invite;
    expect(after.pushEnabled).toBe(true);
    const list = json(await owner.get("/api/contacts")).contacts;
    expect(list[0].pushEnabled).toBe(true);

    await owner.post(`/api/contacts/${a.id}/invite/reset`);
    expect((await guest.get(`/api/invite/${token}`)).statusCode).toBe(404);
    expect(json(await owner.get("/api/contacts")).contacts[0].pushEnabled).toBe(false);
    // tampered token
    expect((await guest.get(`/api/invite/${token.slice(0, -2)}xx`)).statusCode).toBe(404);
  });
});

describe("device API security", () => {
  let dev: DeviceClient;
  beforeAll(async () => {
    const owner = await registerUser(env.app, "01711000040");
    const creds = json(await owner.post("/api/devices", { name: "Guard 1" }));
    dev = new DeviceClient(env.app, creds.deviceId, creds.deviceSecret);
  });

  it("accepts a correctly signed heartbeat", async () => {
    const res = await dev.post("/heartbeat", { battery: 87, firmware: "0.1.0" });
    expect(res.statusCode).toBe(200);
    expect(json(res).contacts).toEqual([]);
  });

  it("rejects a wrong secret, an old timestamp and a replayed nonce", async () => {
    expect((await dev.req("POST", "/heartbeat", {}, { secret: "wrong-secret" })).statusCode).toBe(401);
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(json(await dev.req("POST", "/heartbeat", {}, { nowSec: old })).error).toBe("device_clock_skew");
    expect((await dev.req("POST", "/heartbeat", {}, { nonce: "fixed-nonce-1" })).statusCode).toBe(200);
    expect(json(await dev.req("POST", "/heartbeat", {}, { nonce: "fixed-nonce-1" })).error).toBe("device_replay");
  });

  it("rejects requests with no signature", async () => {
    const res = await env.app.inject({ method: "POST", url: "/api/device/v1/heartbeat", payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it("stops working after the owner revokes it", async () => {
    const owner = await registerUser(env.app, "01711000041");
    const creds = json(await owner.post("/api/devices", { name: "Old" }));
    const d = new DeviceClient(env.app, creds.deviceId, creds.deviceSecret);
    expect((await d.post("/heartbeat", {})).statusCode).toBe(200);
    await owner.del(`/api/devices/${creds.deviceId}`);
    expect(json(await d.post("/heartbeat", {})).error).toBe("device_unknown");
  });
});

describe("alert flow from the device", () => {
  let owner: Client;
  let dev: DeviceClient;
  let contactIds: string[];

  beforeAll(async () => {
    owner = await registerUser(env.app, "01711000050", "Farha");
    await owner.patch("/api/me", { initialNotifyCount: 1, escalateAfterSec: 60 });
    contactIds = [];
    for (const [i, name] of ["Rima", "Hasan", "Nadia"].entries()) {
      contactIds.push(json(await owner.post("/api/contacts", { name, phone: `0171100006${i}` })).contact.id);
    }
    const creds = json(await owner.post("/api/devices", { name: "Guard" }));
    dev = new DeviceClient(env.app, creds.deviceId, creds.deviceSecret);
  });

  it("runs the whole flow: alert -> SMS targets -> contact opens -> I'm coming -> device sees help -> resolve", async () => {
    const hb = json(await dev.post("/heartbeat", { battery: 90 }));
    expect(hb.contacts.map((c: { name: string }) => c.name)).toEqual(["Rima", "Hasan", "Nadia"]);

    const start = await dev.post("/alerts", {
      trigger: "button",
      clientRef: "boot1-0001",
      battery: 88,
      location: { lat: 23.7808, lng: 90.4219, accuracy: 8 },
    });
    expect(start.statusCode).toBe(201);
    const a = json(start);
    expect(a.firstTier).toHaveLength(1);
    expect(a.firstTier[0].name).toBe("Rima");
    expect(a.firstTier[0].url).toMatch(/^https:\/\/safemate\.test\/a\//);
    expect(a.smsTargets.map((t: { name: string }) => t.name)).toEqual(["Rima"]);
    expect(a.helpComing).toBe(false);

    // A retry of the same request returns the same alert, not a new one.
    const again = json(await dev.post("/alerts", { trigger: "button", clientRef: "boot1-0001" }));
    expect(again.alertId).toBe(a.alertId);
    expect(again.created).toBe(false);

    // Device confirms it sent the SMS.
    const afterSms = json(await dev.post(`/alerts/${a.alertId}/sms-sent`, { phones: ["01711000060"] }));
    expect(afterSms.smsTargets).toEqual([]);

    // Location updates
    const loc = await dev.post(`/alerts/${a.alertId}/locations`, {
      locations: [{ lat: 23.781, lng: 90.422, accuracy: 6 }],
      battery: 87,
    });
    expect(loc.statusCode).toBe(200);

    // Owner sees the alert
    const active = json(await owner.get("/api/alerts/active")).alert;
    expect(active.status).toBe("active");
    expect(active.locations).toHaveLength(2);
    expect(active.deviceName).toBe("Guard");

    // Contact opens the watch link
    const token = a.firstTier[0].url.split("/a/")[1];
    const guest = new Client(env.app);
    const view = json(await guest.get(`/api/watch/${token}`)).view;
    expect(view.ownerName).toBe("Farha");
    expect(view.contactName).toBe("Rima");
    expect(view.lastLocation.lat).toBeCloseTo(23.781);
    expect(view.status).toBe("active");

    // I'm coming
    const ack = json(await guest.post(`/api/watch/${token}/ack`, { type: "coming" })).view;
    expect(ack.myAck).toBe("coming");
    expect(ack.status).toBe("acknowledged");

    const st = json(await dev.get(`/alerts/${a.alertId}`));
    expect(st.helpComing).toBe(true);
    expect(st.comingNames).toEqual(["Rima"]);

    // Escalation does nothing once someone is coming
    await runDueJobs(env);
    const detail = json(await owner.get(`/api/alerts/${a.alertId}`)).alert;
    expect(detail.contacts.filter((c: { notifiedAt: string | null }) => c.notifiedAt)).toHaveLength(1);

    // She is safe
    const res = json(await dev.post(`/alerts/${a.alertId}/resolve`, { reason: "safe" }));
    expect(res.status).toBe("resolved");
    const closed = json(await guest.get(`/api/watch/${token}`)).view;
    expect(closed.status).toBe("resolved");
    expect(closed.locations).toEqual([]); // location hidden after the alert ends
    expect(closed.lastLocation).toBeNull();
    expect((await guest.post(`/api/watch/${token}/ack`, { type: "coming" })).statusCode).toBe(409);
  });

  it("escalates to the next contacts when nobody answers, and 'can't help' escalates at once", async () => {
    const a = json(await dev.post("/alerts", { trigger: "motion", clientRef: "boot1-0002" }));
    expect(a.firstTier.map((t: { name: string }) => t.name)).toEqual(["Rima"]);

    // Nobody answered: next round
    await runDueJobs(env);
    let st = json(await dev.get(`/alerts/${a.alertId}`));
    expect(st.escalationLevel).toBe(2);
    expect(st.smsTargets.map((t: { name: string }) => t.name)).toEqual(["Rima", "Hasan"]);

    // Hasan says he can't help -> Nadia is alerted immediately (job due now)
    const hasan = st.smsTargets.find((t: { name: string }) => t.name === "Hasan");
    const guest = new Client(env.app);
    await guest.post(`/api/watch/${hasan.url.split("/a/")[1]}/ack`, { type: "cant_help" });
    await env.ctx.jobs.tick();
    st = json(await dev.get(`/alerts/${a.alertId}`));
    expect(st.escalationLevel).toBe(3);
    expect(st.smsTargets.map((t: { name: string }) => t.name)).toContain("Nadia");

    // A contact replies "OK" to the device's SMS
    const replied = json(await dev.post(`/alerts/${a.alertId}/sms-ack`, { fromPhone: "+8801711000062" }));
    expect(replied.helpComing).toBe(true);
    expect(replied.comingNames).toEqual(["Nadia"]);

    const events = json(await owner.get(`/api/alerts/${a.alertId}`)).alert.events.map((e: { type: string }) => e.type);
    expect(events).toEqual(expect.arrayContaining(["alert_started", "contacts_notified", "contact_ack"]));
    await dev.post(`/alerts/${a.alertId}/resolve`, { reason: "false_alarm" });
  });

  it("allows only one open alert: a second trigger joins the open one", async () => {
    const one = json(await owner.post("/api/alerts", { source: "app_button", location: { lat: 23.8, lng: 90.4 } }));
    expect(one.created).toBe(true);
    const two = json(await dev.post("/alerts", { trigger: "button", clientRef: "boot1-0003" }));
    expect(two.alertId).toBe(one.alert.id);
    expect(two.created).toBe(false);
    const resolved = json(await owner.post(`/api/alerts/${one.alert.id}/resolve`, { reason: "safe" })).alert;
    expect(resolved.status).toBe("resolved");
    // Locations cannot be added to a closed alert
    expect((await owner.post(`/api/alerts/${one.alert.id}/locations`, { locations: [{ lat: 1, lng: 1 }] })).statusCode).toBe(409);
  });

  it("does not show one user's alert to another user", async () => {
    const stranger = await registerUser(env.app, "01711000099");
    const list = json(await owner.get("/api/alerts")).alerts;
    expect(list.length).toBeGreaterThan(0);
    expect((await stranger.get(`/api/alerts/${list[0].id}`)).statusCode).toBe(404);
    expect((await stranger.post(`/api/alerts/${list[0].id}/resolve`, { reason: "safe" })).statusCode).toBe(404);
  });

  it("sends push messages to contacts who turned notifications on", async () => {
    const owner2 = await registerUser(env.app, "01711000070", "Sadia");
    const c = json(await owner2.post("/api/contacts", { name: "Mitu", phone: "01711000071" })).contact;
    const url: string = json(await owner2.get(`/api/contacts/${c.id}/invite`)).url;
    const guest = new Client(env.app);
    await guest.post(`/api/invite/${url.split("/c/")[1]}/push`, {
      endpoint: "https://push.example.com/mitu",
      keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
    });
    env.ctx.push.sent.length = 0;
    const a = json(await owner2.post("/api/alerts", { source: "app_button" }));
    await new Promise((r) => setTimeout(r, 100));
    const msg = env.ctx.push.sent.find((s) => s.target === `contact:${c.id}`);
    expect(msg?.msg.title).toContain("Sadia needs help");
    expect(msg?.msg.url).toContain("https://safemate.test/a/");
    await owner2.post(`/api/alerts/${a.alert.id}/resolve`, { reason: "safe" });
  });
});

describe("realtime", () => {
  it("delivers alert changes to subscribers through PostgreSQL NOTIFY", async () => {
    const owner = await registerUser(env.app, "01711000090");
    const me = json(await owner.get("/api/me")).me;
    const got: string[] = [];
    const unsub = env.ctx.realtime.subscribe(`user:${me.id}`, (ev) => got.push(ev.kind));
    const a = json(await owner.post("/api/alerts", { source: "app_test" }));
    await owner.post(`/api/alerts/${a.alert.id}/resolve`, { reason: "safe" });
    await new Promise((r) => setTimeout(r, 300));
    unsub();
    expect(got).toEqual(expect.arrayContaining(["started", "resolved"]));
  });
});

describe("account deletion", () => {
  it("deletes the account and all its data", async () => {
    const c = await registerUser(env.app, "01711000080");
    await c.post("/api/contacts", { name: "Rima", phone: "01711000081" });
    expect((await c.del("/api/me", { password: "wrong" })).statusCode).toBe(400);
    expect((await c.del("/api/me", { password: "correct horse 1" })).statusCode).toBe(200);
    const n = await env.ctx.db.query("SELECT count(*)::int AS n FROM contacts WHERE phone_idx = $1", [
      env.ctx.keys.phoneIdx("+8801711000081"),
    ]);
    expect(n.rows[0].n).toBe(0);
  });
});

describe("safety check data", () => {
  it("tells her whether her own phone gets notifications, and when she last tested", async () => {
    const c = await registerUser(env.app, "01711600001", "Sumi Akter");
    let me = json(await c.get("/api/me")).me;
    expect(me.pushEnabled).toBe(false);
    expect(me.lastTestAt).toBeNull();

    await c.post("/api/contacts", { name: "Rima", phone: "01711600011" });
    await c.post("/api/me/push", {
      endpoint: "https://push.example.com/sumi",
      keys: {
        p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
        auth: "tBHItJI5svbpez7KI4CCXg",
      },
    });
    const t = json(await c.post("/api/alerts", { source: "app_test" })).alert;
    me = json(await c.get("/api/me")).me;
    expect(me.pushEnabled).toBe(true);
    expect(Date.parse(me.lastTestAt)).toBeGreaterThan(Date.now() - 60_000);
    await c.post(`/api/alerts/${t.id}/resolve`, { reason: "safe" });
  });
});
