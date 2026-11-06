import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("her history and her data", () => {
  it("deletes a finished alert for real, with her password or PIN", async () => {
    const me = await registerUser(env.app, "01711990001", "Farha Islam");
    await me.post("/api/contacts", { name: "Rima", phone: "01711990011" });
    const a = json(await me.post("/api/alerts", { source: "app_button", location: { lat: 23.78, lng: 90.4 } })).alert;

    // Not while it is on.
    expect(json(await me.post(`/api/alerts/${a.id}/delete`, { password: "correct horse 1" })).error).toBe("alert_open");
    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });

    expect((await me.post(`/api/alerts/${a.id}/delete`, {})).statusCode).toBe(400);
    expect((await me.post(`/api/alerts/${a.id}/delete`, { password: "wrong pass 99" })).statusCode).toBe(403);
    const other = await registerUser(env.app, "01711990002", "Other");
    expect((await other.post(`/api/alerts/${a.id}/delete`, { password: "correct horse 1" })).statusCode).toBe(404);

    expect((await me.post(`/api/alerts/${a.id}/delete`, { password: "correct horse 1" })).statusCode).toBe(200);
    expect(json(await me.get("/api/alerts")).alerts).toHaveLength(0);
    expect((await me.get(`/api/alerts/${a.id}`)).statusCode).toBe(404);
    expect((await env.ctx.db.query("SELECT 1 FROM alert_locations WHERE alert_id = $1", [a.id])).rowCount).toBe(0);
  });

  it("the duress PIN, or a silent alert still running, only hides it: the help goes on", async () => {
    const me = await registerUser(env.app, "01711990003", "Mou");
    await me.post("/api/contacts", { name: "Rima", phone: "01711990013" });
    await me.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });

    // A silent alert (ended with the duress PIN) looks ended in her history...
    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", pin: "1357" });
    expect(json(await me.get("/api/alerts")).alerts[0].status).toBe("resolved");
    // ...and "deleting" it, even with the real PIN, only hides it.
    expect((await me.post(`/api/alerts/${a.id}/delete`, { pin: "2468" })).statusCode).toBe(200);
    expect(json(await me.get("/api/alerts")).alerts).toHaveLength(0);
    const row = (await env.ctx.db.query("SELECT status FROM alerts WHERE id = $1", [a.id])).rows[0];
    expect(row.status).not.toBe("resolved");
    await me.post("/api/alerts/silent/end", { pin: "2468" });

    // A finished alert "deleted" with the duress PIN stays in the database.
    const b = json(await me.post("/api/alerts", { source: "app_test" })).alert;
    await me.post(`/api/alerts/${b.id}/resolve`, { reason: "safe", pin: "2468" });
    expect((await me.post(`/api/alerts/${b.id}/delete`, { pin: "1357" })).statusCode).toBe(200);
    expect(json(await me.get("/api/alerts")).alerts).toHaveLength(0);
    expect((await env.ctx.db.query("SELECT 1 FROM alerts WHERE id = $1", [b.id])).rowCount).toBe(1);
  });

  it("downloads everything kept about her, with the password, as her history shows it", async () => {
    const me = await registerUser(env.app, "01711990004", "Nadia");
    await me.post("/api/contacts", { name: "Rima Akter", phone: "01711990014" });
    await me.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });
    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe", pin: "1357" }); // silent alert

    expect((await me.post("/api/me/export", { password: "nope nope 1" })).statusCode).toBe(400);
    const res = await me.post("/api/me/export", { password: "correct horse 1" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="safemate-my-data-\d{4}-\d{2}-\d{2}\.json"/);
    const d = json(res);
    expect(d.account.name).toBe("Nadia");
    expect(d.trustedPeople).toEqual([expect.objectContaining({ name: "Rima Akter", phone: "+8801711990014" })]);
    expect(d.alerts).toHaveLength(1);
    expect(d.alerts[0].status).toBe("resolved"); // the silent alert looks ended here too
    expect(JSON.stringify(d)).not.toMatch(/duress/i);
    expect(d.signedIn.length).toBeGreaterThan(0);
    expect(new Client(env.app).post("/api/me/export", { password: "x" })).toBeTruthy();
  });
});
