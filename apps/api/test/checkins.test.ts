import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askCheckins, getCheckinToday } from "../src/services/checkins.ts";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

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

// Today in Bangladesh, at 12:01 (her check-in is at 12:00), so the test never crosses midnight there.
const dhakaDate = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
const NOON = new Date(`${dhakaDate}T06:01:00Z`);
const TODAY = new Date(`${dhakaDate}T12:00:00Z`).getUTCDay();
const minutes = (n: number) => new Date(NOON.getTime() + n * 60_000);

/** A woman with one contact (notifications on) and notifications on her own phone. */
async function woman(phone: string, opts: { push?: boolean } = {}) {
  const c = await registerUser(env.app, phone, "Moushumi");
  const contactId: string = json(await c.post("/api/contacts", { name: "Rima", phone: `01713${phone.slice(-5)}9` })).contact.id;
  const invite: string = json(await c.get(`/api/contacts/${contactId}/invite`)).url;
  await new Client(env.app).post(`/api/invite/${invite.split("/c/")[1]}/push`, {
    endpoint: `https://push.example.com/c${phone}`,
    keys: PUSH_KEYS,
  });
  if (opts.push !== false) await c.post("/api/me/push", { endpoint: `https://push.example.com/u${phone}`, keys: PUSH_KEYS });
  const userId: string = json(await c.get("/api/me")).me.id;
  return { c, userId, contactId };
}

const turnOn = (c: Client, days = [0, 1, 2, 3, 4, 5, 6]) => c.put("/api/me/checkin", { on: true, time: "12:00", days });
const row = async (userId: string) => (await env.ctx.db.query("SELECT * FROM checkins WHERE user_id = $1", [userId])).rows[0];

/** Run the steps (ask again / reminder / alert) of a check-in made for one due time. */
async function runStep(checkinId: string, step: string, dueAt?: string) {
  // NOON is today at 12:01 in Dhaka, so later in the day every step is already due: hold the others back.
  await env.ctx.db.query(
    `UPDATE jobs SET run_at = CASE
         WHEN payload->>'checkinId' = $1 AND payload->>'step' = $2 AND ($3::text IS NULL OR payload->>'dueAt' = $3)
         THEN now() - interval '1 second' ELSE now() + interval '1 day' END
     WHERE done_at IS NULL AND kind = 'checkin'`,
    [checkinId, step, dueAt ?? null],
  );
  return env.ctx.jobs.tick();
}

describe("daily check-in", () => {
  it("is off until she turns it on, and needs people and notifications", async () => {
    const { c } = await woman("01711500001", { push: false });
    expect(json(await c.get("/api/me")).me.checkin).toEqual({ on: false, time: "22:00", days: [0, 1, 2, 3, 4, 5, 6] });
    expect(json(await c.get("/api/checkins/today")).today).toBeNull();

    const res = await turnOn(c);
    expect(res.statusCode).toBe(400);
    expect(json(res).error).toBe("checkin_needs_notifications");
    await c.post("/api/me/push", { endpoint: "https://push.example.com/u01711500001", keys: PUSH_KEYS });
    expect((await c.put("/api/me/checkin", { on: true, time: "25:00", days: [1] })).statusCode).toBe(400);
    expect((await c.put("/api/me/checkin", { on: true, time: "21:30", days: [] })).statusCode).toBe(400);
    expect((await c.put("/api/me/checkin", { on: true, time: "21:30", days: [5, 6] })).statusCode).toBe(200);
    expect(json(await c.get("/api/me")).me.checkin).toEqual({ on: true, time: "21:30", days: [5, 6] });

    const lone = await registerUser(env.app, "01711500002", "Lone");
    await lone.post("/api/me/push", { endpoint: "https://push.example.com/lone", keys: PUSH_KEYS });
    expect(json(await turnOn(lone)).error).toBe("checkin_needs_people");
  });

  it("asks at her time with one-tap answers; 'I'm home' from the notification ends it, nobody is told", async () => {
    const { c, userId, contactId } = await woman("01711500003");
    await turnOn(c);
    // Not before her time, and not on a day she turned off.
    expect(await askCheckins(env.ctx, minutes(-2))).toBe(0);
    await turnOn(c, [(TODAY + 1) % 7]);
    expect(await askCheckins(env.ctx, NOON)).toBe(0);
    await turnOn(c);

    env.ctx.push.sent.length = 0;
    expect(await askCheckins(env.ctx, NOON)).toBeGreaterThanOrEqual(1);
    const msg = env.ctx.push.sent.find((p) => p.target === `user:${userId}`)!.msg;
    expect(msg.title).toBe("Are you home safe?");
    expect(msg.actions!.map((a) => a.action)).toEqual(["home", "later"]);
    expect(msg.answerUrl).toMatch(/^\/api\/checkin\//);
    expect(env.ctx.push.sent.some((p) => p.target === `contact:${contactId}`)).toBe(false);
    // asked once a day only
    expect(await askCheckins(env.ctx, minutes(1))).toBe(0);

    const today = json(await c.get("/api/checkins/today")).today;
    expect(today.state).toBe("waiting");
    expect(today.canSnooze).toBe(true);

    // The service worker answers with the signed link: no cookie.
    const anon = new Client(env.app);
    expect((await anon.post(msg.answerUrl!, { answer: "home" })).statusCode).toBe(200);
    expect((await anon.post("/api/checkin/not-a-real-token", { answer: "home" })).statusCode).toBe(404);
    expect((await row(userId)).answer).toBe("home");
    expect(json(await c.get("/api/checkins/today")).today.state).toBe("done");

    const r = await row(userId);
    expect(await runStep(r.id, "alert")).toBeGreaterThanOrEqual(1);
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();
  });

  it("no answer: a reminder 10 minutes before, then her people are alerted", async () => {
    const { c, userId, contactId } = await woman("01711500004");
    await turnOn(c);
    await askCheckins(env.ctx, NOON);
    const r = await row(userId);
    expect(new Date(r.due_at).getTime()).toBe(minutes(30).getTime());

    env.ctx.push.sent.length = 0;
    await runStep(r.id, "remind");
    expect(env.ctx.push.sent.map((p) => p.target)).toEqual([`user:${userId}`]);
    expect(env.ctx.push.sent[0]!.msg.title).toBe("Still no answer");

    await runStep(r.id, "alert");
    const alert = json(await c.get("/api/alerts/active")).alert;
    expect(alert.source).toBe("daily_checkin");
    const push = env.ctx.push.sent.find((p) => p.target === `contact:${contactId}`)!;
    expect(push.msg.title).toContain("didn't answer her check-in");
    const w = json(await new Client(env.app).get(`/api/watch/${alert.contacts[0].watchUrl.split("/a/")[1]}`)).view;
    expect(w.checkinMissedAt).toBe(NOON.toISOString());
    expect(json(await c.get("/api/checkins/today")).today.state).toBe("alerted");

    // A late "I'm home" from the old notification changes nothing: the alert is ended in the app, with her PIN.
    await c.post(`/api/alerts/${alert.id}/resolve`, { reason: "safe" });
  });

  it("'30 min later' asks again later, at most twice; the old timer does nothing", async () => {
    const { c, userId } = await woman("01711500005");
    await turnOn(c);
    await askCheckins(env.ctx, NOON);
    const first = await row(userId);

    const later = json(await c.post("/api/checkins/today", { answer: "later" })).today;
    expect(later.state).toBe("waiting");
    const moved = await row(userId);
    expect(moved.snoozes).toBe(1);
    expect(new Date(moved.due_at).getTime() - Date.now()).toBeGreaterThan(59 * 60_000);

    // The first deadline has passed: nothing happens.
    await runStep(first.id, "alert", new Date(first.due_at).toISOString());
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();

    // Asked again, with the new deadline.
    env.ctx.push.sent.length = 0;
    await runStep(first.id, "ask", new Date(moved.due_at).toISOString());
    expect(env.ctx.push.sent.find((p) => p.target === `user:${userId}`)!.msg.title).toBe("Are you home safe?");

    expect(json(await c.post("/api/checkins/today", { answer: "later" })).today.canSnooze).toBe(false);
    const third = await c.post("/api/checkins/today", { answer: "later" });
    expect(json(third).error).toBe("checkin_no_more_later");

    expect(json(await c.post("/api/checkins/today", { answer: "home" })).today.state).toBe("done");
  });

  it("'Not today' skips one day (and can be taken back); turning it off calls off a waiting question", async () => {
    const { c, userId } = await woman("01711500006");
    await turnOn(c);
    expect(json(await c.post("/api/checkins/today", { answer: "skip" })).today.state).toBe("skipped");
    expect(await askCheckins(env.ctx, NOON)).toBe(0);
    await c.post("/api/checkins/today", { answer: "undo" });
    expect(await row(userId)).toBeUndefined();

    await askCheckins(env.ctx, NOON);
    expect((await getCheckinToday(env.ctx, userId))!.state).toBe("waiting");
    await c.put("/api/me/checkin", { on: false, time: "12:00", days: [TODAY] });
    expect((await row(userId)).answer).toBe("skipped");
    expect(json(await c.get("/api/checkins/today")).today).toBeNull();
    await runStep((await row(userId)).id, "alert");
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();
  });

  it("never alerts about a question her phone didn't get", async () => {
    const { c, userId } = await woman("01711500007");
    await turnOn(c);
    // Her notifications stopped working since she turned it on.
    await env.ctx.db.query("DELETE FROM push_subscriptions WHERE user_id = $1", [userId]);
    await askCheckins(env.ctx, NOON);
    expect((await row(userId)).answer).toBe("unreached");
    expect(json(await c.get("/api/checkins/today")).today.state).toBe("unreached");
    const jobs = await env.ctx.db.query("SELECT 1 FROM jobs WHERE kind = 'checkin' AND payload->>'checkinId' = $1", [
      (await row(userId)).id,
    ]);
    expect(jobs.rowCount).toBe(0);
  });

  it("is not asked during an alert, nor long after her time (the server was off)", async () => {
    const { c, userId } = await woman("01711500008");
    await turnOn(c);
    expect(await askCheckins(env.ctx, minutes(121))).toBe(0);
    const a = json(await c.post("/api/alerts", { source: "app_button" })).alert;
    expect(await askCheckins(env.ctx, NOON)).toBe(0);
    expect(await row(userId)).toBeUndefined();
    await c.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
  });
});
