import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("admin page", () => {
  it("is only for ADMIN_PHONES, and shows counts but nobody's details", async () => {
    const admin = await registerUser(env.app, "01711980001", "Mithun");
    const user = await registerUser(env.app, "01711980002", "Farha Islam");
    await user.post("/api/contacts", { name: "Rima Akter", phone: "01711980011" });
    await user.post("/api/alerts", { source: "app_test" });

    // Not configured: nobody is admin, and the page doesn't exist.
    expect(json(await admin.get("/api/me")).me.isAdmin).toBe(false);
    expect((await admin.get("/api/admin/stats")).statusCode).toBe(404);

    env.ctx.config.adminPhones = ["01711-980001"];
    expect(json(await admin.get("/api/me")).me.isAdmin).toBe(true);
    expect(json(await user.get("/api/me")).me.isAdmin).toBe(false);
    expect((await user.get("/api/admin/stats")).statusCode).toBe(404);

    const res = await admin.get("/api/admin/stats");
    expect(res.statusCode).toBe(200);
    const s = json(res).stats;
    expect(s.users.total).toBeGreaterThanOrEqual(2);
    expect(s.contacts.total).toBeGreaterThanOrEqual(1);
    expect(s.alerts.test7).toBeGreaterThanOrEqual(1);
    expect(s.server.lateJobs).toBe(0);
    expect(s.server.dbBytes).toBeGreaterThan(0);
    const text = res.body;
    for (const secret of ["Farha", "Rima", "01711980002", "8801711980011"]) expect(text).not.toContain(secret);
    env.ctx.config.adminPhones = [];
  });
});
