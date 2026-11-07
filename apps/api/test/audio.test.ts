import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgeOldAudio } from "../src/services/audio.ts";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const SOUND = Buffer.concat([Buffer.from("1a45dfa3", "hex"), Buffer.from("pretend this is opus audio ".repeat(40))]);
const watchToken = (url: string) => url.split("/a/")[1]!;

/** POST raw audio the way the browser does. */
function upload(c: Client, alertId: string, seq: number, body = SOUND, type = "audio/webm;codecs=opus") {
  return env.app.inject({
    method: "POST",
    url: `/api/alerts/${alertId}/audio?seq=${seq}&ms=30000`,
    headers: { cookie: c.cookie, "x-safemate": "1", "content-type": type },
    payload: body,
  });
}

describe("sound recording during an alert", () => {
  let c: Client;
  let alertId: string;
  let rimaUrl: string;

  beforeAll(async () => {
    c = await registerUser(env.app, "01711700001", "Joya Das");
    await c.post("/api/contacts", { name: "Rima", phone: "01711700011" });
    const a = json(await c.post("/api/alerts", { source: "app_button" })).alert;
    alertId = a.id;
    rimaUrl = a.contacts[0].watchUrl;
  });

  it("is off until she turns it on", async () => {
    expect(json(await c.get("/api/me")).me.settings.recordAudio).toBe(false);
    const res = await upload(c, alertId, 0);
    expect(res.statusCode).toBe(403);
    expect(json(res).error).toBe("audio_off");
    expect(json(await c.patch("/api/me", { recordAudio: true })).me.settings.recordAudio).toBe(true);
    // Another setting on the same screen: the safety score on Home is on until she hides it.
    expect(json(await c.get("/api/me")).me.settings.showSafetyScore).toBe(true);
    expect(json(await c.patch("/api/me", { showSafetyScore: false })).me.settings.showSafetyScore).toBe(false);
    expect(json(await c.patch("/api/me", { recordAudio: true })).me.settings.showSafetyScore).toBe(false);
  });

  it("stores clips encrypted, once each, and only real audio", async () => {
    const res = await upload(c, alertId, 0);
    expect(res.statusCode).toBe(201);
    const clip = json(res).clip;
    expect(clip.seq).toBe(0);
    expect(clip.durationMs).toBe(30000);

    // a retry of the same clip doesn't make a second one
    expect(json(await upload(c, alertId, 0)).clip.id).toBe(clip.id);
    expect((await upload(c, alertId, 1, SOUND, "text/plain")).statusCode).toBe(400);
    expect((await upload(c, alertId, 99)).statusCode).toBe(409);

    const row = (await env.ctx.db.query("SELECT data FROM alert_audio WHERE alert_id = $1", [alertId])).rows[0];
    expect(row.data.includes(Buffer.from("pretend this is opus"))).toBe(false);
  });

  it("she can play and download it; nobody else's account can", async () => {
    const detail = json(await c.get(`/api/alerts/${alertId}`)).alert;
    expect(detail.audio).toHaveLength(1);
    expect(detail.events.some((e: { type: string }) => e.type === "audio_started")).toBe(true);

    const play = await c.get(`/api/alerts/${alertId}/audio/${detail.audio[0].id}`);
    expect(play.statusCode).toBe(200);
    expect(play.headers["content-type"]).toContain("audio/webm");
    expect(play.rawPayload.equals(SOUND)).toBe(true);
    const dl = await c.get(`/api/alerts/${alertId}/audio/${detail.audio[0].id}?download=1`);
    expect(dl.headers["content-disposition"]).toMatch(/attachment; filename="safemate-\d{4}-\d\d-\d\d-1\.webm"/);

    const other = await registerUser(env.app, "01711700002", "Someone Else");
    expect((await other.get(`/api/alerts/${alertId}/audio/${detail.audio[0].id}`)).statusCode).toBe(404);
    expect((await upload(other, alertId, 1)).statusCode).toBe(404);
  });

  it("her people hear it while the alert is on, and not after", async () => {
    const guest = new Client(env.app);
    const view = json(await guest.get(`/api/watch/${watchToken(rimaUrl)}`)).view;
    expect(view.audio).toHaveLength(1);
    const clip = await guest.get(`/api/watch/${watchToken(rimaUrl)}/audio/${view.audio[0].id}`);
    expect(clip.rawPayload.equals(SOUND)).toBe(true);

    await c.post(`/api/alerts/${alertId}/resolve`, { reason: "safe" });
    expect(json(await guest.get(`/api/watch/${watchToken(rimaUrl)}`)).view.audio).toEqual([]);
    expect((await guest.get(`/api/watch/${watchToken(rimaUrl)}/audio/${view.audio[0].id}`)).statusCode).toBe(404);
    expect((await upload(c, alertId, 1)).statusCode).toBe(409);
    // she still has it
    expect(json(await c.get(`/api/alerts/${alertId}`)).alert.audio).toHaveLength(1);
  });

  it("is deleted 30 days after the alert ended", async () => {
    await env.ctx.db.query("UPDATE alerts SET resolved_at = now() - interval '31 days' WHERE id = $1", [alertId]);
    expect(await purgeOldAudio(env.ctx.db, 30)).toBe(1);
    expect(json(await c.get(`/api/alerts/${alertId}`)).alert.audio).toEqual([]);
  });
});
