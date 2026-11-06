import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("is this your number?", () => {
  it("the contact confirms or rejects the number she saved; a wrong one warns her", async () => {
    const me = await registerUser(env.app, "01711991001", "Farha Islam");
    const userId = json(await me.get("/api/me")).me.id;
    const id = json(await me.post("/api/contacts", { name: "Rima", phone: "01711991011" })).contact.id;
    const token = json(await me.get(`/api/contacts/${id}/invite`)).url.split("/c/")[1];
    const c = new Client(env.app);

    const view = json(await c.get(`/api/invite/${token}`)).invite;
    expect(view.phoneHint).toBe("01711-•••011");
    expect(view.phoneCheck).toBeNull();
    expect(JSON.stringify(view)).not.toContain("991011");

    env.ctx.push.sent.length = 0;
    expect(json(await c.post(`/api/invite/${token}/phone`, { answer: "wrong" })).invite.phoneCheck).toBe("wrong");
    await new Promise((r) => setTimeout(r, 50));
    expect(env.ctx.push.sent.find((p) => p.target === `user:${userId}`)?.msg.title).toBe("Rima says the number you saved is wrong");
    expect(json(await me.get("/api/contacts")).contacts[0].phoneCheck).toBe("wrong");

    // She fixes the number: the old answer no longer applies.
    await me.patch(`/api/contacts/${id}`, { phone: "01711991012" });
    expect(json(await me.get("/api/contacts")).contacts[0].phoneCheck).toBeNull();
    const token2 = json(await me.get(`/api/contacts/${id}/invite`)).url.split("/c/")[1];
    expect(json(await c.post(`/api/invite/${token2}/phone`, { answer: "ok" })).invite.phoneCheck).toBe("ok");
    // Changing only the name keeps it.
    await me.patch(`/api/contacts/${id}`, { name: "Rima Akter" });
    expect(json(await me.get("/api/contacts")).contacts[0].phoneCheck).toBe("ok");

    expect((await c.post(`/api/invite/${token}x/phone`, { answer: "ok" })).statusCode).toBe(404);
    expect((await c.post(`/api/invite/${token2}/phone`, { answer: "maybe" })).statusCode).toBe(400);
  });
});
