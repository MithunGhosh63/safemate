import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keys } from "../src/lib/crypto.ts";
import { NAME_COLUMNS, openName, sealName, sealNameWith, useNameKeys } from "../src/lib/names.ts";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

describe("names are stored encrypted (P15)", () => {
  it("seals and opens, and a sealed value can't be read with another key", () => {
    const s = sealName("Farha Islam");
    expect(s).toMatch(/^enc1:/);
    expect(s).not.toContain("Farha");
    expect(sealName("Farha Islam")).not.toBe(s); // random IV: equal names don't look equal
    expect(openName(s)).toBe("Farha Islam");
    expect(sealName(s)).toBe(s); // copying a sealed value doesn't seal it twice
    const other = sealNameWith(new Keys("x".repeat(64)), "Farha Islam");
    expect(openName(other)).toBe(other);
  });

  it("no name or note is ever stored in plain text, and every screen still shows them", async () => {
    const me = await registerUser(env.app, "01711992001", "Farha Islam");
    await me.patch("/api/me", { smsName: "Farha", name: "Farha Islam Mou" });
    const rima = json(await me.post("/api/contacts", { name: "Rima Akter", phone: "01711992011" })).contact;
    await me.post("/api/contacts", { name: "Hasan", phone: "01711992012" });
    await me.patch(`/api/contacts/${rima.id}`, { name: "Rima A." });
    const token = json(await me.get(`/api/contacts/${rima.id}/invite`)).url.split("/c/")[1];
    const c = new Client(env.app);
    await c.post(`/api/invite/${token}/locate`);
    const trip = json(await me.post("/api/trips", { minutes: 30, note: "Home from Dhanmondi", followers: [rima.id] })).trip;
    await me.post(`/api/trips/${trip.id}/end`, { reason: "arrived" });
    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    const watch = a.contacts.find((x: { name: string }) => x.name === "Rima A.").watchUrl.split("/a/")[1];
    await c.post(`/api/watch/${watch}/ack`, { type: "coming" });

    // What she and her people see is readable.
    expect(json(await me.get("/api/me")).me).toMatchObject({ name: "Farha Islam Mou", smsName: "Farha" });
    expect(
      json(await me.get("/api/contacts"))
        .contacts.map((x: { name: string }) => x.name)
        .sort(),
    ).toEqual(["Hasan", "Rima A."]);
    const detail = json(await me.get(`/api/alerts/${a.id}`)).alert;
    expect(detail.contacts.find((x: { ackType: string }) => x.ackType === "coming").name).toBe("Rima A.");
    expect(JSON.stringify(detail.events)).toContain("Rima A.");
    expect(json(await c.get(`/api/watch/${watch}`)).view).toMatchObject({ ownerName: "Farha Islam Mou", contactName: "Rima A." });
    expect(json(await c.get(`/api/invite/${token}`)).invite.ownerName).toBe("Farha Islam Mou");
    expect(json(await me.get("/api/locate")).requests[0].contactName).toBe("Rima A.");

    // What is stored is not.
    for (const [table, , col] of NAME_COLUMNS) {
      const plain = await env.ctx.db.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${col} IS NOT NULL AND ${col} NOT LIKE 'enc1:%'`,
      );
      expect(plain.rows[0].n, `${table}.${col}`).toBe(0);
    }
    const ev = await env.ctx.db.query(
      `SELECT count(*)::int AS n FROM alert_events WHERE (data ? 'name' AND data->>'name' NOT LIKE 'enc1:%')
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->'names') = 'array' THEN data->'names' ELSE '[]' END) x WHERE x NOT LIKE 'enc1:%')`,
    );
    expect(ev.rows[0].n).toBe(0);
    const raw = await env.ctx.db.query("SELECT convert_to(string_agg(name, ','), 'UTF8') AS b FROM contacts");
    expect(Buffer.from(raw.rows[0].b).toString()).not.toContain("Hasan");
    useNameKeys(env.ctx.keys);
  });
});
