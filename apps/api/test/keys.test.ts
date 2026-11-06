import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createCtx } from "../src/ctx.ts";
import { ensureKeys } from "../src/db/keys.ts";
import { Keys } from "../src/lib/crypto.ts";
import { Client, DeviceClient, TEST_DB, json, registerUser, setup, type TestEnv } from "./helpers.ts";
import { useNameKeys } from "../src/lib/names.ts";

const A = "test-secret-test-secret-test-secret-123"; // the key the test server runs with
const B = "a-brand-new-secret-for-rotation-00000000001";
const WRONG = "some-wrong-secret-that-was-never-used-000002";
const SOUND = Buffer.from("1a45dfa3 pretend audio ".repeat(30));
const PHOTO = Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from("pretend photo ".repeat(30))]);

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

/** The same database, served with other keys (like restarting with a new .env). */
async function serverWith(secret: string, old: string | null) {
  const config = loadConfig({ databaseUrl: TEST_DB, appSecret: secret, appSecretOld: old, publicUrl: "https://safemate.test" });
  return buildApp(createCtx(config, env.ctx.db, () => {}));
}
const keyId = async () => (await env.ctx.db.query("SELECT value FROM app_meta WHERE key = 'key_id'")).rows[0]?.value;
const token = (url: string, part: "/a/" | "/c/") => url.split(part)[1]!;

describe("changing APP_SECRET", () => {
  const phone = "01711800001";
  let deviceId: string;
  let deviceSecret: string;
  let alertId: string;
  let clipId: string;
  let watchUrl: string;
  let inviteUrl: string;
  let contactId: string;
  let photoId: string;
  let tripId: string;

  beforeAll(async () => {
    await ensureKeys(env.ctx.db, new Keys(A));
    const c = await registerUser(env.app, phone, "Rehana Parvin");
    contactId = json(await c.post("/api/contacts", { name: "Rima", phone: "01711800011" })).contact.id;
    inviteUrl = json(await c.get(`/api/contacts/${contactId}/invite`)).url;
    const dev = json(await c.post("/api/devices", { name: "Guard" }));
    deviceId = dev.deviceId;
    deviceSecret = dev.deviceSecret;
    await c.patch("/api/me", { recordAudio: true });
    const a = json(await c.post("/api/alerts", { source: "app_button" })).alert;
    alertId = a.id;
    watchUrl = a.contacts[0].watchUrl;
    const up = await env.app.inject({
      method: "POST",
      url: `/api/alerts/${alertId}/audio?seq=0&ms=30000`,
      headers: { cookie: c.cookie, "x-safemate": "1", "content-type": "audio/webm" },
      payload: SOUND,
    });
    clipId = json(up).clip.id;
    const image = (url: string, cookie: string) =>
      env.app.inject({ method: "POST", url, headers: { cookie, "x-safemate": "1", "content-type": "image/jpeg" }, payload: PHOTO });
    photoId = json(await image(`/api/alerts/${alertId}/photos`, c.cookie)).photo.id;
    tripId = json(await c.post("/api/trips", { minutes: 60, vehicle: "Dhaka Metro Ga 11-2233" })).trip.id;
    expect((await image(`/api/trips/${tripId}/photo`, c.cookie)).statusCode).toBe(200);
  });

  it("refuses to start with a wrong key, and changes nothing", async () => {
    await expect(ensureKeys(env.ctx.db, new Keys(WRONG))).rejects.toThrow(/APP_SECRET does not match/);
    await expect(ensureKeys(env.ctx.db, new Keys(B, WRONG))).rejects.toThrow(/APP_SECRET does not match/);
    expect(await keyId()).toBe(new Keys(A).keyId);
  });

  it("moves everything to the new key: log in, numbers, devices, sound, old links", async () => {
    // Names are sealed; the database client opens them (lib/names.ts).
    const rehana = async () =>
      (await env.ctx.db.query("SELECT name, phone_idx FROM users")).rows.find((r) => r.name === "Rehana Parvin");
    const before = (await rehana()).phone_idx;
    await ensureKeys(env.ctx.db, new Keys(B, A), () => {});
    expect(await keyId()).toBe(new Keys(B).keyId);
    // Names now open with the new key alone.
    useNameKeys(new Keys(B));
    const after = (await rehana()).phone_idx;
    expect(after.equals(before)).toBe(false);
    useNameKeys(new Keys(B, A));

    const app = await serverWith(B, A);
    const c = new Client(app);
    expect((await c.post("/api/auth/login", { phone, password: "correct horse 1" })).statusCode).toBe(200);
    expect(json(await c.get("/api/me")).me.phone).toBe("+8801711800001");
    expect(json(await c.get("/api/contacts")).contacts[0].phone).toBe("+8801711800011");

    // the device keeps its secret: no need to add it again
    expect((await new DeviceClient(app, deviceId, deviceSecret).post("/heartbeat", {})).statusCode).toBe(200);

    const clip = await c.get(`/api/alerts/${alertId}/audio/${clipId}`);
    expect(clip.rawPayload.equals(SOUND)).toBe(true);
    expect((await c.get(`/api/alerts/${alertId}/photos/${photoId}`)).rawPayload.equals(PHOTO)).toBe(true);
    expect((await c.get(`/api/trips/${tripId}/photo`)).rawPayload.equals(PHOTO)).toBe(true);
    expect(json(await c.get("/api/trips/active")).trip.vehicle).toBe("Dhaka Metro Ga 11-2233");

    // links sent before the change still open while APP_SECRET_OLD is set...
    expect((await new Client(app).get(`/api/watch/${token(watchUrl, "/a/")}`)).statusCode).toBe(200);
    expect((await new Client(app).get(`/api/invite/${token(inviteUrl, "/c/")}`)).statusCode).toBe(200);
    await app.close();

    // ...and stop once it is removed; new links work.
    const later = await serverWith(B, null);
    expect((await new Client(later).get(`/api/watch/${token(watchUrl, "/a/")}`)).statusCode).toBe(404);
    const c2 = new Client(later);
    await c2.post("/api/auth/login", { phone, password: "correct horse 1" });
    const fresh = json(await c2.get(`/api/contacts/${contactId}/invite`)).url;
    expect((await new Client(later).get(`/api/invite/${token(fresh, "/c/")}`)).statusCode).toBe(200);
    await later.close();
  });

  it("does nothing on the next start", async () => {
    let moved = false;
    await ensureKeys(env.ctx.db, new Keys(B, A), () => (moved = true));
    await ensureKeys(env.ctx.db, new Keys(B));
    expect(moved).toBe(false);
  });
});
