import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newRecoveryCode, normalizeRecoveryCode } from "../src/services/auth.ts";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("recovery code (forgot password without SMS)", () => {
  it("looks like ABCD-EFGH-JKMN-PQRS, with no letters that are easy to misread", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const c = newRecoveryCode();
      expect(c).toMatch(/^[A-HJKMNP-TV-Z2-9]{4}(-[A-HJKMNP-TV-Z2-9]{4}){3}$/);
      seen.add(c);
    }
    expect(seen.size).toBe(200);
    expect(normalizeRecoveryCode(" abcd-efgh jkmn-pqrs ")).toBe("ABCDEFGHJKMNPQRS");
  });

  it("needs the password to make one, works once, and signs out everywhere else", async () => {
    const phone = await registerUser(env.app, "01711960001", "Farha Islam");
    expect(json(await phone.get("/api/me")).me.recoveryCreatedAt).toBeNull();
    expect((await phone.post("/api/me/recovery", { password: "nope nope 1" })).statusCode).toBe(400);
    const made = json(await phone.post("/api/me/recovery", { password: "correct horse 1" }));
    expect(made.me.recoveryCreatedAt).not.toBeNull();
    const row = (await env.ctx.db.query("SELECT recovery_hash FROM users WHERE id = $1", [made.me.id])).rows[0];
    expect(row.recovery_hash).not.toContain(made.code.replace(/-/g, ""));

    // A new code replaces the old one.
    const old = made.code;
    const code = json(await phone.post("/api/me/recovery", { password: "correct horse 1" })).code;
    const other = new Client(env.app);
    const bad = await other.post("/api/auth/recover", { phone: "01711960001", code: old, newPassword: "brand new pass 7" });
    expect(bad.statusCode).toBe(401);
    expect(json(bad).error).toBe("wrong_phone_or_code");
    // Same answer for a number with no account.
    expect(json(await other.post("/api/auth/recover", { phone: "01711969999", code, newPassword: "brand new pass 7" })).error).toBe(
      "wrong_phone_or_code",
    );

    const ok = await other.post("/api/auth/recover", {
      phone: "01711960001",
      code: code.toLowerCase().replace(/-/g, " "),
      newPassword: "brand new pass 7",
    });
    expect(ok.statusCode).toBe(200);
    expect(json(ok).me.recoveryCreatedAt).toBeNull();
    expect((await phone.get("/api/me")).statusCode).toBe(401); // the old phone is signed out
    expect((await other.get("/api/me")).statusCode).toBe(200);
    // The new password works; the code doesn't, a second time.
    expect(
      (await new Client(env.app).post("/api/auth/login", { phone: "01711960001", password: "brand new pass 7" })).statusCode,
    ).toBe(200);
    expect(
      (await new Client(env.app).post("/api/auth/recover", { phone: "01711960001", code, newPassword: "another pass 8" })).statusCode,
    ).toBe(401);
  });

  it("locks out after too many wrong codes, like wrong passwords", async () => {
    await registerUser(env.app, "01711960002", "Mou");
    const c = new Client(env.app);
    let last = 0;
    for (let i = 0; i < 6; i++) {
      last = (
        await c.post("/api/auth/recover", { phone: "01711960002", code: "AAAA-BBBB-CCCC-DDDD", newPassword: "brand new pass 7" })
      ).statusCode;
    }
    expect(last).toBe(429);
  });
});
