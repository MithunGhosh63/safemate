import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BulkSmsBdProvider, LogProvider, SmsNetBdProvider } from "../src/services/sms.ts";
import { Client, DeviceClient, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
let log: LogProvider;
beforeAll(async () => {
  env = await setup();
  log = env.ctx.sms.provider as LogProvider;
});
afterAll(async () => {
  await env.close();
});
beforeEach(() => {
  log.sent.length = 0;
});

const settle = () => new Promise((r) => setTimeout(r, 150));
const lastCodeTo = (phone: string) => {
  const m = [...log.sent].reverse().find((s) => s.to === phone);
  return m?.text.match(/\b(\d{6})\b/)?.[1] ?? null;
};
/** Pretend the last code was sent long enough ago to ask for a new one. */
const ageCodes = () => env.ctx.db.query("UPDATE phone_codes SET created_at = created_at - interval '2 minutes'");

describe("gateway adapters", () => {
  it("sms.net.bd: POST form, success is { error: 0 }", async () => {
    let seen: { url: string; body: string } | null = null;
    const ok = new SmsNetBdProvider("KEY", "SafeMate", async (url, init) => {
      seen = { url: String(url), body: String(init?.body) };
      return new Response(JSON.stringify({ error: 0, msg: "Request successfully submitted" }));
    });
    await ok.send("+8801711000011", "hello");
    expect(seen!.url).toBe("https://api.sms.net.bd/sendsms");
    expect(seen!.body).toContain("to=8801711000011");
    expect(seen!.body).toContain("api_key=KEY");
    const bad = new SmsNetBdProvider("KEY", "", async () => new Response(JSON.stringify({ error: 417, msg: "Insufficient balance" })));
    await expect(bad.send("+8801711000011", "hi")).rejects.toThrow(/417/);
  });

  it("bulksmsbd: success is response_code 202, Bangla goes as unicode", async () => {
    const urls: string[] = [];
    const p = new BulkSmsBdProvider("KEY", "8809617", async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ response_code: 202, success_message: "SMS Submitted Successfully" }));
    });
    await p.send("+8801711000011", "hello");
    await p.send("+8801711000011", "ফারহা");
    expect(urls[0]).toContain("number=8801711000011");
    expect(urls[0]).toContain("type=text");
    expect(urls[1]).toContain("type=unicode");
    const bad = new BulkSmsBdProvider(
      "KEY",
      "X",
      async () => new Response(JSON.stringify({ response_code: 1007, error_message: "Balance Insufficient" })),
    );
    await expect(bad.send("+8801711000011", "hi")).rejects.toThrow(/1007/);
  });
});

describe("forgot password", () => {
  it("resets the password with an SMS code and signs out everywhere else", async () => {
    const old = await registerUser(env.app, "01711500001", "Reset Me");
    const guest = new Client(env.app);

    // Unknown number: same answer, nothing sent
    expect(json(await guest.post("/api/auth/reset/request", { phone: "01711500099" }))).toEqual({ ok: true });
    expect(json(await guest.post("/api/auth/reset/request", { phone: "01711500001" }))).toEqual({ ok: true });
    await settle();
    expect(log.sent.map((s) => s.to)).toEqual(["+8801711500001"]);
    const code = lastCodeTo("+8801711500001")!;
    expect(log.sent[0]!.text).toContain("password reset code");

    // Asking again within a minute sends nothing more
    await guest.post("/api/auth/reset/request", { phone: "01711500001" });
    await settle();
    expect(log.sent).toHaveLength(1);

    const wrong = await guest.post("/api/auth/reset/confirm", {
      phone: "01711500001",
      code: code === "000000" ? "111111" : "000000",
      newPassword: "brand new pass 1",
    });
    expect(wrong.statusCode).toBe(400);
    expect(json(wrong).error).toBe("wrong_code");

    const ok = await guest.post("/api/auth/reset/confirm", { phone: "01711500001", code, newPassword: "brand new pass 1" });
    expect(ok.statusCode).toBe(200);
    expect(json(ok).me.phoneVerified).toBe(true); // owning the phone proves it
    expect((await guest.get("/api/me")).statusCode).toBe(200); // signed in here
    expect((await old.get("/api/me")).statusCode).toBe(401); // and out everywhere else
    // The code works once
    expect(
      (await guest.post("/api/auth/reset/confirm", { phone: "01711500001", code, newPassword: "another pass 22" })).statusCode,
    ).toBe(400);
    expect(
      (await new Client(env.app).post("/api/auth/login", { phone: "01711500001", password: "brand new pass 1" })).statusCode,
    ).toBe(200);
  });

  it("gives up after 5 wrong codes", async () => {
    await registerUser(env.app, "01711500002", "Guess Me");
    const guest = new Client(env.app);
    await guest.post("/api/auth/reset/request", { phone: "01711500002" });
    await settle();
    const code = lastCodeTo("+8801711500002")!;
    const wrongCode = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) {
      await guest.post("/api/auth/reset/confirm", { phone: "01711500002", code: wrongCode, newPassword: "brand new pass 1" });
    }
    // Even the right code no longer works: ask for a new one
    expect(
      (await guest.post("/api/auth/reset/confirm", { phone: "01711500002", code, newPassword: "brand new pass 1" })).statusCode,
    ).toBe(400);
  });

  it("codes expire, and at most 5 are sent per hour", async () => {
    await registerUser(env.app, "01711500003", "Slow Me");
    const guest = new Client(env.app);
    await guest.post("/api/auth/reset/request", { phone: "01711500003" });
    await settle();
    const code = lastCodeTo("+8801711500003")!;
    await env.ctx.db.query("UPDATE phone_codes SET expires_at = now() - interval '1 second'");
    expect(
      (await guest.post("/api/auth/reset/confirm", { phone: "01711500003", code, newPassword: "brand new pass 1" })).statusCode,
    ).toBe(400);

    for (let i = 0; i < 6; i++) {
      await ageCodes();
      await guest.post("/api/auth/reset/request", { phone: "01711500003" });
      await settle();
    }
    expect(log.sent.filter((s) => s.to === "+8801711500003")).toHaveLength(5);
  });

  it("says plainly when SMS is not set up", async () => {
    const sms = env.ctx.sms as unknown as { provider: unknown };
    const saved = sms.provider;
    sms.provider = null;
    try {
      expect((await new Client(env.app).post("/api/auth/reset/request", { phone: "01711500001" })).statusCode).toBe(503);
      expect(json(await env.app.inject({ method: "GET", url: "/api/config" })).smsEnabled).toBe(false);
    } finally {
      sms.provider = saved;
    }
    expect(json(await env.app.inject({ method: "GET", url: "/api/config" })).smsEnabled).toBe(true);
  });
});

describe("phone verification", () => {
  it("confirms the number with a code", async () => {
    const me = await registerUser(env.app, "01711510001", "Verify Me");
    expect(json(await me.get("/api/me")).me.phoneVerified).toBe(false);
    expect(json(await me.post("/api/me/verify/request")).sent).toBe(true);
    const again = await me.post("/api/me/verify/request");
    expect(again.statusCode).toBe(429);
    expect(json(again).error).toBe("code_cooldown");
    const code = lastCodeTo("+8801711510001")!;
    expect((await me.post("/api/me/verify/confirm", { code: "12345" })).statusCode).toBe(400); // format
    expect(json(await me.post("/api/me/verify/confirm", { code })).me.phoneVerified).toBe(true);
    expect(json(await me.post("/api/me/verify/request")).verified).toBe(true);
  });

  it("a reset code can't verify, and a verify code can't reset", async () => {
    const me = await registerUser(env.app, "01711510002", "Mix Me");
    await me.post("/api/me/verify/request");
    const verifyCode = lastCodeTo("+8801711510002")!;
    expect(
      (
        await new Client(env.app).post("/api/auth/reset/confirm", {
          phone: "01711510002",
          code: verifyCode,
          newPassword: "brand new pass 1",
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe("daily SMS limit", () => {
  it("stops sending at the limit", async () => {
    const before = env.ctx.config.sms.dailyLimit;
    const sent = (await env.ctx.db.query<{ n: number }>("SELECT count(*)::int AS n FROM sms_log WHERE ok")).rows[0]!.n;
    env.ctx.config.sms.dailyLimit = sent;
    try {
      const me = await registerUser(env.app, "01711520001", "Limit Me");
      const r = await me.post("/api/me/verify/request");
      expect(r.statusCode).toBe(502);
      expect(log.sent).toHaveLength(0);
      const row = (await env.ctx.db.query("SELECT ok, error FROM sms_log ORDER BY id DESC LIMIT 1")).rows[0];
      expect(row).toMatchObject({ ok: false, error: "daily_limit" });
    } finally {
      env.ctx.config.sms.dailyLimit = before;
    }
  });

  it("keeps no phone numbers or texts in the log", async () => {
    const dump = (await env.ctx.db.query<{ t: string }>("SELECT string_agg(row_to_json(l)::text, ' ') AS t FROM sms_log l")).rows[0]!
      .t;
    expect(dump).not.toMatch(/8801711/);
    expect(dump).not.toMatch(/SafeMate/);
  });
});

describe("invite by SMS", () => {
  it("texts the invite link once a day", async () => {
    const me = await registerUser(env.app, "01711530001", "ফারহা");
    await me.patch("/api/me", { smsName: "Farha" });
    const c = json(await me.post("/api/contacts", { name: "Rima", phone: "01711530011" })).contact;
    expect(json(await me.post(`/api/contacts/${c.id}/invite/sms`))).toEqual({ ok: true });
    expect(log.sent[0]!.to).toBe("+8801711530011");
    expect(log.sent[0]!.text).toMatch(/^Farha added you as a trusted person on SafeMate/);
    expect(log.sent[0]!.text).toContain("https://safemate.test/c/");
    expect((await me.post(`/api/contacts/${c.id}/invite/sms`)).statusCode).toBe(429);
    const other = await registerUser(env.app, "01711530002");
    expect((await other.post(`/api/contacts/${c.id}/invite/sms`)).statusCode).toBe(404);
  });
});

describe("alert SMS from the server", () => {
  it("texts people without notifications, never twice, and tells them she is safe", async () => {
    const me = await registerUser(env.app, "01711540001", "Nila");
    await me.patch("/api/me", { initialNotifyCount: 2 });
    const rima = json(await me.post("/api/contacts", { name: "Rima", phone: "01711540011" })).contact;
    await me.post("/api/contacts", { name: "Hasan", phone: "01711540012" });
    // Rima has notifications on: she gets a push, not an SMS
    const invite: string = json(await me.get(`/api/contacts/${rima.id}/invite`)).url;
    await new Client(env.app).post(`/api/invite/${invite.split("/c/")[1]}/push`, {
      endpoint: "https://push.example.com/rima-sms",
      keys: {
        p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
        auth: "tBHItJI5svbpez7KI4CCXg",
      },
    });
    log.sent.length = 0;

    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    await settle();
    expect(log.sent.map((s) => s.to)).toEqual(["+8801711540012"]);
    expect(log.sent[0]!.text).toMatch(/^SafeMate SOS: Nila needs help\. .*https:\/\/safemate\.test\/a\//);
    const detail = json(await me.get(`/api/alerts/${a.id}`)).alert;
    expect(detail.contacts.find((c: { name: string }) => c.name === "Hasan").smsAt).not.toBeNull();
    expect(detail.events.map((e: { type: string }) => e.type)).toContain("sms_from_server");

    log.sent.length = 0;
    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
    await settle();
    expect(log.sent).toEqual([{ to: "+8801711540012", text: "SafeMate: Nila is safe now. Thank you for helping." }]);
  });

  it("asks people to check on her when a PIN is set but the password ended the alert", async () => {
    const me = await registerUser(env.app, "01711560001", "Sumi");
    await me.post("/api/contacts", { name: "Rima", phone: "01711560011" });
    await me.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });
    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    await settle();
    log.sent.length = 0;
    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", password: "correct horse 1" });
    await settle();
    expect(log.sent).toEqual([
      {
        to: "+8801711560011",
        text: "SafeMate: Sumi's alert was ended with her password, not her PIN. Please call her to check she is OK.",
      },
    ]);
  });

  it("sends the duress warning, and nothing for tests or device alerts", async () => {
    const me = await registerUser(env.app, "01711550001", "Tisha");
    await me.post("/api/contacts", { name: "Rima", phone: "01711550011" });
    await me.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });

    log.sent.length = 0;
    const t = json(await me.post("/api/alerts", { source: "app_test" })).alert;
    await settle();
    expect(log.sent).toHaveLength(0); // tests never cost an SMS
    await me.post(`/api/alerts/${t.id}/resolve`, { reason: "safe", pin: "2468" });

    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    await settle();
    log.sent.length = 0;
    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", pin: "1357" });
    await settle();
    expect(log.sent).toHaveLength(1);
    expect(log.sent[0]!.text).toMatch(/^SafeMate WARNING: Tisha was forced to cancel her alert/);
    await me.post("/api/alerts/silent/end", { pin: "2468" });

    // Device alerts: the device texts people itself
    const creds = json(await me.post("/api/devices", { name: "Guard" }));
    log.sent.length = 0;
    const d = json(
      await new DeviceClient(env.app, creds.deviceId, creds.deviceSecret).post("/alerts", { trigger: "button", clientRef: "sms-1" }),
    );
    await settle();
    expect(log.sent).toHaveLength(0);
    expect(d.smsTargets).toHaveLength(1);
  });
});
