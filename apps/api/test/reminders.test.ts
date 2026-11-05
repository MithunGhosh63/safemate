import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isDaytimeInDhaka, remindTests } from "../src/services/reminders.ts";
import { json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const PUSH_KEYS = {
  p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
  auth: "tBHItJI5svbpez7KI4CCXg",
};
// 14:00 in Dhaka
const noon = () => {
  const d = new Date();
  d.setUTCHours(8, 0, 0, 0);
  return d;
};

describe("monthly test reminder", () => {
  it("only in the daytime in Bangladesh", () => {
    expect(isDaytimeInDhaka(new Date("2026-11-06T04:00:00Z"))).toBe(true); // 10:00
    expect(isDaytimeInDhaka(new Date("2026-11-06T13:59:00Z"))).toBe(true); // 19:59
    expect(isDaytimeInDhaka(new Date("2026-11-06T14:00:00Z"))).toBe(false); // 20:00
    expect(isDaytimeInDhaka(new Date("2026-11-06T20:00:00Z"))).toBe(false); // 02:00
  });

  it("reminds once a month, only phones with notifications, never during an alert", async () => {
    const her = await registerUser(env.app, "01711970001", "Farha Islam");
    const id = json(await her.get("/api/me")).me.id;
    await her.post("/api/contacts", { name: "Rima", phone: "01711970011" });
    const quiet = await registerUser(env.app, "01711970002", "No Push"); // no notifications: never reminded
    const quietId = json(await quiet.get("/api/me")).me.id;
    await env.ctx.db.query("UPDATE users SET created_at = now() - interval '40 days' WHERE id = ANY($1)", [[id, quietId]]);

    // A new account isn't reminded, and neither is one without notifications.
    await her.post("/api/me/push", { endpoint: "https://push.example.com/her-reminder", keys: PUSH_KEYS });
    env.ctx.push.sent.length = 0;

    // During an alert: no.
    const a = json(await her.post("/api/alerts", { source: "app_button" })).alert;
    expect(await remindTests(env.ctx, noon())).toBe(0);
    await her.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
    env.ctx.push.sent.length = 0;

    // At night: no.
    const night = noon();
    night.setUTCHours(20);
    expect(await remindTests(env.ctx, night)).toBe(0);

    expect(await remindTests(env.ctx, noon())).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    expect(env.ctx.push.sent.map((p) => p.target)).toEqual([`user:${id}`]);
    expect(env.ctx.push.sent[0]!.msg.title).toBe("Time for a SafeMate check");

    // Not again the same month.
    expect(await remindTests(env.ctx, noon())).toBe(0);

    // A month later, but she tested last week: no.
    await env.ctx.db.query("UPDATE users SET test_reminded_at = now() - interval '31 days' WHERE id = $1", [id]);
    const t = json(await her.post("/api/alerts", { source: "app_test" })).alert;
    await her.post(`/api/alerts/${t.id}/resolve`, { reason: "safe" });
    expect(await remindTests(env.ctx, noon())).toBe(0);
  });
});
