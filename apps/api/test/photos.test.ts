import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const JPEG = Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from("pretend jpeg ".repeat(200))]);
function upload(c: Client, alertId: string, body = JPEG, type = "image/jpeg") {
  return env.app.inject({
    method: "POST",
    url: `/api/alerts/${alertId}/photos`,
    headers: { cookie: c.cookie, "x-safemate": "1", "content-type": type },
    payload: body,
  });
}

describe("photos during an alert", () => {
  it("are stored encrypted, shown to her people while it is on, and kept in her history", async () => {
    const me = await registerUser(env.app, "01711993001", "Farha Islam");
    await me.post("/api/contacts", { name: "Rima", phone: "01711993011" });
    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    const token = a.contacts[0].watchUrl.split("/a/")[1];

    const res = await upload(me, a.id);
    expect(res.statusCode).toBe(201);
    const photo = json(res).photo;
    expect(photo.bytes).toBe(JPEG.length);

    // Not readable in the database.
    const row = (await env.ctx.db.query("SELECT data FROM alert_photos WHERE id = $1", [photo.id])).rows[0];
    expect(row.data.includes(Buffer.from("pretend jpeg"))).toBe(false);

    const detail = json(await me.get(`/api/alerts/${a.id}`)).alert;
    expect(detail.photos.map((p: { id: string }) => p.id)).toEqual([photo.id]);
    expect(detail.events.some((e: { type: string }) => e.type === "photo_added")).toBe(true);

    const c = new Client(env.app);
    const view = json(await c.get(`/api/watch/${token}`)).view;
    expect(view.photos).toHaveLength(1);
    const seen = await env.app.inject({ method: "GET", url: `/api/watch/${token}/photos/${photo.id}` });
    expect(seen.headers["content-type"]).toContain("image/jpeg");
    expect(seen.rawPayload.equals(JPEG)).toBe(true);

    // Others can't.
    const other = await registerUser(env.app, "01711993002", "Other");
    expect((await upload(other, a.id)).statusCode).toBe(404);
    expect((await other.get(`/api/alerts/${a.id}/photos/${photo.id}`)).statusCode).toBe(404);
    expect((await upload(me, a.id, JPEG, "text/plain")).statusCode).toBeGreaterThanOrEqual(400);

    await me.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
    expect((await upload(me, a.id)).statusCode).toBe(409);
    expect((await c.get(`/api/watch/${token}/photos/${photo.id}`)).statusCode).toBe(404);
    expect(json(await c.get(`/api/watch/${token}`)).view.photos).toEqual([]);
    const mine = await env.app.inject({
      method: "GET",
      url: `/api/alerts/${a.id}/photos/${photo.id}?download=1`,
      headers: { cookie: me.cookie },
    });
    expect(mine.rawPayload.equals(JPEG)).toBe(true);
    expect(mine.headers["content-disposition"]).toMatch(/attachment; filename="safemate-photo-.*\.jpg"/);
  });

  it("at most 20 per alert", async () => {
    const me = await registerUser(env.app, "01711993003", "Mou");
    const a = json(await me.post("/api/alerts", { source: "app_button" })).alert;
    for (let i = 0; i < 20; i++) expect((await upload(me, a.id, Buffer.from(`p${i}`))).statusCode).toBe(201);
    expect(json(await upload(me, a.id)).error).toBe("photo_limit");
  });
});
