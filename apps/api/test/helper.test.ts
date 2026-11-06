import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("how far away help is", () => {
  it("a contact who is coming shares where they are; only she sees it, only while it matters", async () => {
    const owner = await registerUser(env.app, "01711950001", "Farha Islam");
    await owner.post("/api/contacts", { name: "Rima", phone: "01711950011" });
    await owner.post("/api/contacts", { name: "Hasan", phone: "01711950012" });
    const a = json(await owner.post("/api/alerts", { source: "app_button", location: { lat: 23.78, lng: 90.4, accuracy: 10 } })).alert;
    const rima = a.contacts.find((c: { name: string }) => c.name === "Rima").watchUrl.split("/a/")[1];
    const c = new Client(env.app);
    const here = { location: { lat: 23.79, lng: 90.41, accuracy: 20 } };

    // Not before "I'm coming".
    const early = await c.post(`/api/watch/${rima}/location`, here);
    expect(early.statusCode).toBe(409);
    expect(json(early).error).toBe("not_coming");

    await c.post(`/api/watch/${rima}/ack`, { type: "coming" });
    expect((await c.post(`/api/watch/${rima}/location`, here)).statusCode).toBe(200);
    let mine = json(await owner.get(`/api/alerts/${a.id}`)).alert;
    expect(mine.contacts.find((x: { name: string }) => x.name === "Rima").helperLocation).toMatchObject({ lat: 23.79, lng: 90.41 });
    expect(mine.contacts.find((x: { name: string }) => x.name === "Hasan").helperLocation).toBeNull();
    // Other contacts never see it.
    expect(JSON.stringify(json(await c.get(`/api/watch/${rima}`)).view)).not.toContain("90.41");

    // "I can't come" forgets it.
    await c.post(`/api/watch/${rima}/ack`, { type: "cant_help" });
    mine = json(await owner.get(`/api/alerts/${a.id}`)).alert;
    expect(mine.contacts.find((x: { name: string }) => x.name === "Rima").helperLocation).toBeNull();

    // Ending the alert forgets it too, and stops new points.
    await c.post(`/api/watch/${rima}/ack`, { type: "coming" });
    await c.post(`/api/watch/${rima}/location`, here);
    await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
    const row = (await env.ctx.db.query("SELECT helper_lat FROM alert_contacts WHERE alert_id = $1 ORDER BY priority LIMIT 1", [a.id]))
      .rows[0];
    expect(row.helper_lat).toBeNull();
    const late = await c.post(`/api/watch/${rima}/location`, here);
    expect(late.statusCode).toBe(409);
    expect(json(late).error).toBe("alert_closed");
  });
});
