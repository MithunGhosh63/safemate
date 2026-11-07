import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgeOldMessages } from "../src/services/messages.ts";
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

/** A woman with two people (the first gets notifications) and notifications on her phone. */
async function woman(phone: string) {
  const c = await registerUser(env.app, phone, "Sadia Khan");
  await c.patch("/api/me", { initialNotifyCount: 2 });
  const ids: string[] = [];
  for (const [i, n] of ["Rupa Das", "Tanvir Ahmed"].entries()) {
    ids.push(json(await c.post("/api/contacts", { name: n, phone: `01714${phone.slice(-4)}${i}0` })).contact.id);
  }
  const invite: string = json(await c.get(`/api/contacts/${ids[0]}/invite`)).url;
  await new Client(env.app).post(`/api/invite/${invite.split("/c/")[1]}/push`, {
    endpoint: `https://push.example.com/m${phone}`,
    keys: PUSH_KEYS,
  });
  await c.post("/api/me/push", { endpoint: `https://push.example.com/w${phone}`, keys: PUSH_KEYS });
  const userId: string = json(await c.get("/api/me")).me.id;
  return { c, ids, userId };
}

const token = (url: string) => url.split(/\/[af]\//)[1]!;

describe("messages during an alert", () => {
  it("she and her people write to each other; each side is told; sealed at rest; read-only after the end", async () => {
    const { c, ids, userId } = await woman("01711600001");
    const alert = json(await c.post("/api/alerts", { source: "app_button" })).alert;
    const rupa = alert.contacts.find((x: { name: string }) => x.name === "Rupa Das");
    const tanvir = alert.contacts.find((x: { name: string }) => x.name === "Tanvir Ahmed");
    const anon = new Client(env.app);

    env.ctx.push.sent.length = 0;
    expect((await c.post(`/api/alerts/${alert.id}/messages`, { body: "Call me" })).statusCode).toBe(200);
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)!.msg).toMatchObject({ title: "Sadia", body: "Call me" });

    env.ctx.push.sent.length = 0;
    expect((await anon.post(`/api/watch/${token(rupa.watchUrl)}/messages`, { body: "I'm coming" })).statusCode).toBe(200);
    expect(env.ctx.push.sent.find((p) => p.target === `user:${userId}`)!.msg).toMatchObject({ title: "Rupa Das", body: "I'm coming" });

    const hers = json(await c.get(`/api/alerts/${alert.id}/messages`));
    expect(hers.open).toBe(true);
    expect(
      hers.messages.map((m: { body: string; mine: boolean; her: boolean; name: string }) => [m.body, m.mine, m.her, m.name]),
    ).toEqual([
      ["Call me", true, true, "Sadia Khan"],
      ["I'm coming", false, false, "Rupa Das"],
    ]);
    // Another of her people sees the whole thread, nothing as theirs.
    const his = json(await anon.get(`/api/watch/${token(tanvir.watchUrl)}/messages`));
    expect(his.messages.map((m: { mine: boolean }) => m.mine)).toEqual([false, false]);
    expect(json(await anon.get(`/api/watch/${token(rupa.watchUrl)}/messages`)).messages[1].mine).toBe(true);

    const raw = (await env.ctx.db.query("SELECT body::bytea AS b FROM messages WHERE alert_id = $1", [alert.id])).rows;
    expect(raw.every((r) => !String(r.b).includes("Call me") && !String(r.b).includes("coming"))).toBe(true);

    expect((await c.post(`/api/alerts/${alert.id}/messages`, { body: "   " })).statusCode).toBe(400);
    const other = await registerUser(env.app, "01711600002", "Other");
    expect((await other.get(`/api/alerts/${alert.id}/messages`)).statusCode).toBe(404);
    expect((await anon.get("/api/watch/not-a-token/messages")).statusCode).toBe(404);

    await c.post(`/api/alerts/${alert.id}/resolve`, { reason: "safe" });
    expect(json(await c.get(`/api/alerts/${alert.id}/messages`)).open).toBe(false);
    const late = await anon.post(`/api/watch/${token(rupa.watchUrl)}/messages`, { body: "Are you OK?" });
    expect(late.statusCode).toBe(409);
    expect(json(late).error).toBe("chat_closed");
  });

  it("is closed during a duress alert: nothing shows, and nothing reaches her phone", async () => {
    const { c, userId } = await woman("01711600003");
    await c.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });
    const alert = json(await c.post("/api/alerts", { source: "app_button" })).alert;
    const rupa = alert.contacts.find((x: { name: string }) => x.name === "Rupa Das");
    await c.post(`/api/alerts/${alert.id}/messages`, { body: "Help" });
    await c.post(`/api/alerts/${alert.id}/resolve`, { reason: "safe", pin: "1357" }); // looks ended, still on

    env.ctx.push.sent.length = 0;
    const view = json(await new Client(env.app).get(`/api/watch/${token(rupa.watchUrl)}/messages`));
    expect(view).toEqual({ messages: [], open: false });
    expect(
      (await new Client(env.app).post(`/api/watch/${token(rupa.watchUrl)}/messages`, { body: "Where are you?" })).statusCode,
    ).toBe(409);
    expect(env.ctx.push.sent.some((p) => p.target === `user:${userId}`)).toBe(false);
  });
});

describe("messages during a safe trip", () => {
  it("between her and the people following it, and gone once the trip ends", async () => {
    const { c, ids, userId } = await woman("01711600004");
    const trip = json(await c.post("/api/trips", { minutes: 30, followers: [ids[0]] })).trip;
    const follow = token(trip.followers[0].url);
    const anon = new Client(env.app);

    env.ctx.push.sent.length = 0;
    await c.post(`/api/trips/${trip.id}/messages`, { body: "Running late" });
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)!.msg.url).toContain("/f/");
    await anon.post(`/api/follow/${follow}/messages`, { body: "OK, take care" });
    expect(env.ctx.push.sent.some((p) => p.target === `user:${userId}`)).toBe(true);
    expect(json(await anon.get(`/api/follow/${follow}/messages`)).messages.map((m: { body: string }) => m.body)).toEqual([
      "Running late",
      "OK, take care",
    ]);

    await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" });
    expect((await c.post(`/api/trips/${trip.id}/messages`, { body: "Home" })).statusCode).toBe(409);
    await purgeOldMessages(env.ctx);
    expect((await env.ctx.db.query("SELECT 1 FROM messages WHERE trip_id = $1", [trip.id])).rowCount).toBe(0);
  });
});
