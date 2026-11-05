import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceOf } from "../src/services/sessions.ts";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const settle = () => new Promise((r) => setTimeout(r, 100));

describe("where she is signed in", () => {
  it("names browsers in plain words", () => {
    const android =
      "Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
    expect(deviceOf(android)).toEqual({ browser: "Chrome", os: "Android" });
    expect(
      deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"),
    ).toEqual({
      browser: "Safari",
      os: "iPhone",
    });
    expect(
      deviceOf("Mozilla/5.0 (Linux; Android 14; SM-A515F) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36"),
    ).toEqual({
      browser: "Samsung Internet",
      os: "Android",
    });
    expect(deviceOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0")).toEqual({
      browser: "Edge",
      os: "Windows",
    });
    expect(deviceOf(null)).toEqual({ browser: null, os: null });
  });

  it("lists her sessions, tells her phones about a new sign-in, and signs out the others", async () => {
    const phone = await registerUser(env.app, "01711900001", "Farha Islam");
    const userId = json(await phone.get("/api/me")).me.id;
    env.ctx.push.sent.length = 0;

    const laptop = new Client(env.app);
    expect((await laptop.post("/api/auth/login", { phone: "01711900001", password: "correct horse 1" })).statusCode).toBe(200);
    await settle();
    const push = env.ctx.push.sent.find((p) => p.target === `user:${userId}`);
    expect(push?.msg.title).toBe("New sign-in to SafeMate");
    expect(push?.msg.url).toBe("/settings#sessions");

    const list = json(await phone.get("/api/me/sessions")).sessions;
    expect(list).toHaveLength(2);
    expect(list[0].current).toBe(true);
    expect(list[1].current).toBe(false);
    expect(list[0]).not.toHaveProperty("ip");

    // Someone else can't see or end them.
    const other = await registerUser(env.app, "01711900002", "Other");
    expect(json(await other.get("/api/me/sessions")).sessions).toHaveLength(1);
    await other.del(`/api/me/sessions/${list[1].id}`);
    expect((await laptop.get("/api/me")).statusCode).toBe(200);

    // Sign out one.
    const after = json(await phone.del(`/api/me/sessions/${list[1].id}`)).sessions;
    expect(after).toHaveLength(1);
    expect((await laptop.get("/api/me")).statusCode).toBe(401);

    // Sign out all others; this one stays.
    const a = new Client(env.app);
    const b = new Client(env.app);
    await a.post("/api/auth/login", { phone: "01711900001", password: "correct horse 1" });
    await b.post("/api/auth/login", { phone: "01711900001", password: "correct horse 1" });
    expect(json(await phone.get("/api/me/sessions")).sessions).toHaveLength(3);
    expect(json(await phone.post("/api/me/sessions/end-others")).sessions).toHaveLength(1);
    expect((await a.get("/api/me")).statusCode).toBe(401);
    expect((await b.get("/api/me")).statusCode).toBe(401);
    expect((await phone.get("/api/me")).statusCode).toBe(200);

    // "This phone" can't be ended from this list (that's "Log out").
    const me = json(await phone.get("/api/me/sessions")).sessions[0];
    expect(json(await phone.del(`/api/me/sessions/${me.id}`)).sessions).toHaveLength(1);
    expect((await phone.del("/api/me/sessions/not-a-uuid")).statusCode).toBe(400);
  });
});
