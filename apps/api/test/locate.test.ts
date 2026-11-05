import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const settle = () => new Promise((r) => setTimeout(r, 100));

describe("where are you?", () => {
  let owner: Client;
  let userId: string;
  let contactId: string;
  let token: string;
  let contact: Client;

  beforeAll(async () => {
    owner = await registerUser(env.app, "01711700001", "Farha Islam");
    userId = json(await owner.get("/api/me")).me.id;
    contactId = json(await owner.post("/api/contacts", { name: "Rima Akter", phone: "01711700011" })).contact.id;
    token = json(await owner.get(`/api/contacts/${contactId}/invite`)).url.split("/c/")[1];
    contact = new Client(env.app);
  });

  it("a person asks; she is told, and they can ask only once an hour", async () => {
    expect(json(await contact.get(`/api/invite/${token}/locate`)).locate).toEqual({
      askedAt: null,
      nextAskAt: null,
      sharedUntil: null,
      location: null,
    });
    env.ctx.push.sent.length = 0;
    const asked = json(await contact.post(`/api/invite/${token}/locate`)).locate;
    expect(asked.askedAt).not.toBeNull();
    expect(asked.sharedUntil).toBeNull();
    await settle();
    const push = env.ctx.push.sent.find((p) => p.target === `user:${userId}`);
    expect(push?.msg.title).toBe("Rima Akter asks where you are");

    const again = await contact.post(`/api/invite/${token}/locate`);
    expect(again.statusCode).toBe(429);
    expect(json(again).error).toBe("locate_wait");

    const mine = json(await owner.get("/api/locate"));
    expect(mine.requests).toHaveLength(1);
    expect(mine.requests[0].contactName).toBe("Rima Akter");
    expect(mine.sharing).toEqual([]);
  });

  it("'not now' is never shown to the person who asked", async () => {
    const id = json(await owner.get("/api/locate")).requests[0].id;
    env.ctx.push.sent.length = 0;
    expect(json(await owner.post(`/api/locate/${id}/decline`))).toEqual({ requests: [], sharing: [] });
    await settle();
    expect(env.ctx.push.sent).toHaveLength(0);
    const view = json(await contact.get(`/api/invite/${token}/locate`)).locate;
    expect(view.askedAt).not.toBeNull();
    expect(view.sharedUntil).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/declin|not now/i);
    // An answered ask can't be answered again.
    expect((await owner.post(`/api/locate/${id}/share`, {})).statusCode).toBe(404);
  });

  it("sharing shows her location to that person for 15 minutes, then stops", async () => {
    // A new ask (the hour has passed).
    await env.ctx.db.query("UPDATE locate_requests SET asked_at = asked_at - interval '61 minutes' WHERE contact_id = $1", [
      contactId,
    ]);
    await contact.post(`/api/invite/${token}/locate`);
    const id = json(await owner.get("/api/locate")).requests[0].id;
    env.ctx.push.sent.length = 0;
    const res = json(await owner.post(`/api/locate/${id}/share`, { location: { lat: 23.81, lng: 90.41, accuracy: 12 } }));
    expect(res.requests).toEqual([]);
    expect(res.sharing[0].contactName).toBe("Rima Akter");
    const minutes = (Date.parse(res.sharing[0].until) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14.5);
    expect(minutes).toBeLessThanOrEqual(15);
    await settle();
    const push = env.ctx.push.sent.find((p) => p.target === `contact:${contactId}`);
    expect(push?.msg.title).toBe("Farha Islam shared her location");
    expect(push?.msg.url).toContain(`/c/${token}`);

    let view = json(await contact.get(`/api/invite/${token}/locate`)).locate;
    expect(view.location).toMatchObject({ lat: 23.81, lng: 90.41 });

    await owner.post(`/api/locate/${id}/location`, { location: { lat: 23.82, lng: 90.42 } });
    view = json(await contact.get(`/api/invite/${token}/locate`)).locate;
    expect(view.location).toMatchObject({ lat: 23.82, lng: 90.42 });

    // Another of her people sees nothing; another user can't touch it.
    const other = await registerUser(env.app, "01711700002", "Other");
    expect((await other.post(`/api/locate/${id}/stop`)).statusCode).toBe(200);
    expect(json(await contact.get(`/api/invite/${token}/locate`)).locate.location).not.toBeNull();
    expect((await other.post(`/api/locate/${id}/location`, { location: { lat: 1, lng: 1 } })).statusCode).toBe(404);

    // Stop: the location is gone at once.
    const stopped = json(await owner.post(`/api/locate/${id}/stop`));
    expect(stopped.sharing).toEqual([]);
    view = json(await contact.get(`/api/invite/${token}/locate`)).locate;
    expect(view.location).toBeNull();
    expect(view.sharedUntil).toBeNull();
    const row = (await env.ctx.db.query("SELECT lat FROM locate_requests WHERE id = $1", [id])).rows[0];
    expect(row.lat).toBeNull();
    expect((await owner.post(`/api/locate/${id}/location`, { location: { lat: 23.8, lng: 90.4 } })).statusCode).toBe(409);
  });

  it("a bad or old invite link can't ask", async () => {
    expect((await contact.post(`/api/invite/${token}x/locate`)).statusCode).toBe(404);
  });
});
