import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LogProvider } from "../src/services/sms.ts";
import { Client, json, registerUser, runDueJobs, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const PUSH_KEYS = {
  p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
  auth: "tBHItJI5svbpez7KI4CCXg",
};
const DHAKA = { lat: 23.7808, lng: 90.4075, accuracy: 12 };
const watchToken = (url: string) => url.split("/a/")[1]!;

/** Owner with two contacts; Rima has notifications on, and so does the owner's own phone. */
async function owner(phone: string, name: string) {
  const c = await registerUser(env.app, phone, name);
  await c.patch("/api/me", { initialNotifyCount: 2 });
  const ids: string[] = [];
  for (const [i, n] of ["Rima", "Hasan"].entries()) {
    ids.push(json(await c.post("/api/contacts", { name: n, phone: `01713${phone.slice(-4)}${i}0` })).contact.id);
  }
  const invite: string = json(await c.get(`/api/contacts/${ids[0]}/invite`)).url;
  await new Client(env.app).post(`/api/invite/${invite.split("/c/")[1]}/push`, {
    endpoint: `https://push.example.com/c${phone}`,
    keys: PUSH_KEYS,
  });
  await c.post("/api/me/push", { endpoint: `https://push.example.com/u${phone}`, keys: PUSH_KEYS });
  const userId: string = json(await c.get("/api/me")).me.id;
  return { c, ids, userId };
}

/** Run only the jobs made for one due time of a trip (what the clock would do at that moment). */
async function runJobsFor(tripId: string, dueAt: string) {
  await env.ctx.db.query(
    "UPDATE jobs SET run_at = now() - interval '1 second' WHERE done_at IS NULL AND payload->>'tripId' = $1 AND payload->>'dueAt' = $2",
    [tripId, dueAt],
  );
  return env.ctx.jobs.tick();
}

describe("safe trip", () => {
  it("starts one trip at a time, within limits", async () => {
    const { c } = await owner("01711400001", "Mitu");
    expect((await c.post("/api/trips", { minutes: 2 })).statusCode).toBe(400);
    expect((await c.post("/api/trips", { minutes: 241 })).statusCode).toBe(400);

    const res = await c.post("/api/trips", { minutes: 30, note: "Home from campus", location: DHAKA });
    expect(res.statusCode).toBe(201);
    const trip = json(res).trip;
    expect(trip.note).toBe("Home from campus");
    expect(trip.graceSec).toBe(300);
    expect(trip.lastLocation.lat).toBeCloseTo(DHAKA.lat);
    const minutes = (Date.parse(trip.dueAt) - Date.parse(trip.startedAt)) / 60_000;
    expect(minutes).toBeGreaterThan(29.9);
    expect(minutes).toBeLessThan(30.1);

    expect(json(await c.get("/api/trips/active")).trip.id).toBe(trip.id);
    const again = await c.post("/api/trips", { minutes: 30 });
    expect(again.statusCode).toBe(409);
    expect(json(again).error).toBe("trip_active");

    await c.post(`/api/trips/${trip.id}/end`, { reason: "cancelled" });
  });

  it("'I'm here' ends it, forgets where she went, and nobody is alerted", async () => {
    const { c, userId } = await owner("01711400002", "Lamia");
    const trip = json(await c.post("/api/trips", { minutes: 20, note: "Dhanmondi", location: DHAKA })).trip;
    expect(json(await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" }))).toEqual({ ok: true });
    expect(json(await c.get("/api/trips/active")).trip).toBeNull();

    const row = (await env.ctx.db.query("SELECT * FROM trips WHERE id = $1", [trip.id])).rows[0];
    expect(row.end_reason).toBe("arrived");
    expect(row.note).toBeNull();
    expect(row.last_lat).toBeNull();

    await runDueJobs(env);
    const alerts = await env.ctx.db.query("SELECT 1 FROM alerts WHERE user_id = $1", [userId]);
    expect(alerts.rowCount).toBe(0);
    expect((await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" })).statusCode).toBe(409);
  });

  it("reminds her when time is up, then alerts her people with her last location", async () => {
    const { c, ids, userId } = await owner("01711400003", "Sadia");
    const trip = json(await c.post("/api/trips", { minutes: 15, note: "Rickshaw to Mirpur", location: DHAKA })).trip;
    const later = { lat: 23.8069, lng: 90.3687, accuracy: 20 };
    expect((await c.post(`/api/trips/${trip.id}/location`, { location: later })).statusCode).toBe(200);
    env.ctx.push.sent.length = 0;

    // At the due time: only her own phone hears, nobody else.
    await env.ctx.db.query(
      "UPDATE jobs SET run_at = now() - interval '1 second' WHERE done_at IS NULL AND kind = 'trip_due' AND payload->>'tripId' = $1",
      [trip.id],
    );
    await env.ctx.jobs.tick();
    expect(env.ctx.push.sent.map((p) => p.target)).toEqual([`user:${userId}`]);
    expect(env.ctx.push.sent[0]!.msg.body).toContain("I'm here");
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();

    // Grace time over: the alert starts by itself.
    await runJobsFor(trip.id, trip.dueAt);
    const alert = json(await c.get("/api/alerts/active")).alert;
    expect(alert.source).toBe("trip_timer");
    expect(alert.lastLocation.lat).toBeCloseTo(later.lat);
    expect(json(await c.get("/api/trips/active")).trip).toBeNull();

    const push = env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)!;
    expect(push.msg.title).toContain("didn't check in");
    expect(push.msg.body).toContain("Rickshaw to Mirpur");

    const rima = alert.contacts.find((x: { name: string }) => x.name === "Rima");
    const w = json(await new Client(env.app).get(`/api/watch/${watchToken(rima.watchUrl)}`)).view;
    expect(w.trip.note).toBe("Rickshaw to Mirpur");
    expect(w.lastLocation.lat).toBeCloseTo(later.lat);

    // Running the job again (a retry) changes nothing.
    await runDueJobs(env);
    const n = await env.ctx.db.query("SELECT count(*)::int AS n FROM alerts WHERE user_id = $1", [userId]);
    expect(n.rows[0].n).toBe(1);
    await c.post(`/api/alerts/${alert.id}/resolve`, { reason: "safe" });
  });

  it("an extension moves the time; the old timer does nothing", async () => {
    const { c, userId } = await owner("01711400004", "Puja");
    const trip = json(await c.post("/api/trips", { minutes: 10 })).trip;
    const ext = json(await c.post(`/api/trips/${trip.id}/extend`, { minutes: 15 })).trip;
    expect(ext.extendCount).toBe(1);
    expect(Date.parse(ext.dueAt) - Date.parse(trip.dueAt)).toBeGreaterThanOrEqual(15 * 60_000 - 1000);

    env.ctx.push.sent.length = 0;
    await runJobsFor(trip.id, trip.dueAt);
    expect(env.ctx.push.sent).toHaveLength(0);
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();
    expect(json(await c.get("/api/trips/active")).trip.id).toBe(trip.id);

    // Never longer than 12 hours in total.
    for (let i = 0; i < 6; i++) await c.post(`/api/trips/${trip.id}/extend`, { minutes: 120 });
    const tooLong = await c.post(`/api/trips/${trip.id}/extend`, { minutes: 120 });
    expect(tooLong.statusCode).toBe(400);
    expect(json(tooLong).error).toBe("trip_too_long");

    await runDueJobs(env); // every timer, old and new
    const a = json(await c.get("/api/alerts/active")).alert;
    expect(a.source).toBe("trip_timer");
    await c.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
    expect((await env.ctx.db.query("SELECT 1 FROM alerts WHERE user_id = $1", [userId])).rowCount).toBe(1);
  });

  it("with an alert PIN: needs it, and the duress PIN looks like 'I'm here' but warns everyone", async () => {
    const { c, ids, userId } = await owner("01711400005", "Rumana");
    await c.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });
    const trip = json(await c.post("/api/trips", { minutes: 30, note: "Uttara", location: DHAKA })).trip;

    expect(json(await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" })).error).toBe("pin_required");
    expect((await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived", pin: "0000" })).statusCode).toBe(403);
    expect(json(await c.get("/api/trips/active")).trip.id).toBe(trip.id);

    env.ctx.push.sent.length = 0;
    const res = json(await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived", pin: "1357" }));
    expect(res.ok).toBe(true);
    expect(typeof res.silent).toBe("string");
    // Her screens show nothing.
    expect(json(await c.get("/api/trips/active")).trip).toBeNull();
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();
    // Her people get the warning, not a "didn't check in" message.
    const toRima = env.ctx.push.sent.filter((p) => p.target === `contact:${ids[0]}`);
    expect(toRima.map((p) => p.msg.title)).toEqual([expect.stringContaining("may be forced")]);
    const a = (await env.ctx.db.query("SELECT source, duress_at, hidden_from_owner FROM alerts WHERE user_id = $1", [userId])).rows[0];
    expect(a).toMatchObject({ source: "trip_timer", hidden_from_owner: true });
    expect(a.duress_at).not.toBeNull();
    await c.post("/api/alerts/silent/end", { pin: "2468" });

    // A new trip ends with the real PIN as normal.
    const t2 = json(await c.post("/api/trips", { minutes: 30 })).trip;
    expect(json(await c.post(`/api/trips/${t2.id}/end`, { reason: "arrived", pin: "2468" }))).toEqual({ ok: true });
  });

  it("is hers alone", async () => {
    const a = await owner("01711400006", "Nabila");
    const b = await owner("01711400007", "Tonni");
    const trip = json(await a.c.post("/api/trips", { minutes: 30 })).trip;
    expect((await b.c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" })).statusCode).toBe(404);
    expect((await b.c.post(`/api/trips/${trip.id}/extend`, { minutes: 30 })).statusCode).toBe(404);
    expect((await b.c.post(`/api/trips/${trip.id}/location`, { location: DHAKA })).statusCode).toBe(404);
    expect((await new Client(env.app).get("/api/trips/active")).statusCode).toBe(401);
    await a.c.post(`/api/trips/${trip.id}/end`, { reason: "cancelled" });
  });

  it("joins an SOS she already started instead of making a second alert", async () => {
    const { c, userId } = await owner("01711400008", "Shila");
    const trip = json(await c.post("/api/trips", { minutes: 30 })).trip;
    const sos = json(await c.post("/api/alerts", { source: "app_button" })).alert;
    await runDueJobs(env);
    const rows = (await env.ctx.db.query("SELECT id FROM alerts WHERE user_id = $1", [userId])).rows;
    expect(rows.map((r) => r.id)).toEqual([sos.id]);
    const t = (await env.ctx.db.query("SELECT end_reason, alert_id FROM trips WHERE id = $1", [trip.id])).rows[0];
    expect(t).toEqual({ end_reason: "alerted", alert_id: sos.id });
    await c.post(`/api/alerts/${sos.id}/resolve`, { reason: "safe" });
  });
});

describe("vehicle details", () => {
  const JPEG = Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.from("number plate ".repeat(200))]);
  const plate = (c: Client, tripId: string, body = JPEG, type = "image/jpeg") =>
    env.app.inject({
      method: "POST",
      url: `/api/trips/${tripId}/photo`,
      headers: { cookie: c.cookie, "x-safemate": "1", "content-type": type },
      payload: body,
    });

  it("are optional, shown to followers, sealed, and forgotten when she arrives", async () => {
    const { c, ids } = await owner("01711400201", "Rupa");
    const plain = json(await c.post("/api/trips", { minutes: 20 })).trip;
    expect(plain.vehicle).toBeNull();
    expect(plain.vehiclePhoto).toBe(false);
    await c.post(`/api/trips/${plain.id}/end`, { reason: "cancelled" });

    env.ctx.push.sent.length = 0;
    const trip = json(await c.post("/api/trips", { minutes: 20, vehicle: "Dhaka Metro Ga 11-2233", followers: [ids[0]] })).trip;
    expect(trip.vehicle).toBe("Dhaka Metro Ga 11-2233");
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)!.msg.body).toContain("Dhaka Metro Ga 11-2233");
    expect((await plate(c, trip.id)).statusCode).toBe(200);
    expect((await plate(c, trip.id, JPEG, "text/plain")).statusCode).toBeGreaterThanOrEqual(400);
    expect(json(await c.get("/api/trips/active")).trip.vehiclePhoto).toBe(true);

    const row = (await env.ctx.db.query("SELECT vehicle, vehicle_photo FROM trips WHERE id = $1", [trip.id])).rows[0];
    // the database client opens names for us; the raw bytes must not show the plate
    expect(row.vehicle).toBe("Dhaka Metro Ga 11-2233");
    const raw = (await env.ctx.db.query("SELECT vehicle::bytea AS v FROM trips WHERE id = $1", [trip.id])).rows[0];
    expect(String(raw.v)).not.toContain("Dhaka Metro");
    expect(row.vehicle_photo.includes(Buffer.from("number plate"))).toBe(false);

    const token = trip.followers[0].url.split("/f/")[1];
    const v = json(await new Client(env.app).get(`/api/follow/${token}`)).view;
    expect(v.vehicle).toBe("Dhaka Metro Ga 11-2233");
    expect(v.vehiclePhoto).toBe(true);
    const seen = await env.app.inject({ method: "GET", url: `/api/follow/${token}/photo` });
    expect(seen.statusCode).toBe(200);
    expect(seen.rawPayload.equals(JPEG)).toBe(true);

    // Someone else can't add or see it.
    const other = await registerUser(env.app, "01711400202", "Other");
    expect((await plate(other, trip.id)).statusCode).toBe(404);
    expect((await other.get(`/api/trips/${trip.id}/photo`)).statusCode).toBe(404);

    await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" });
    const after = (await env.ctx.db.query("SELECT vehicle, vehicle_photo FROM trips WHERE id = $1", [trip.id])).rows[0];
    expect(after).toEqual({ vehicle: null, vehicle_photo: null });
    expect((await env.app.inject({ method: "GET", url: `/api/follow/${token}/photo` })).statusCode).toBe(404);
    expect(json(await new Client(env.app).get(`/api/follow/${token}`)).view.vehicle).toBeNull();
  });

  it("go into the alert when she doesn't check in: the number in the message, the plate photo with the alert", async () => {
    const { c, ids } = await owner("01711400203", "Joya");
    const trip = json(await c.post("/api/trips", { minutes: 15, vehicle: "CNG 12-3456" })).trip;
    await plate(c, trip.id);
    env.ctx.push.sent.length = 0;
    await runDueJobs(env);
    const alert = json(await c.get("/api/alerts/active")).alert;
    expect(alert.source).toBe("trip_timer");
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)!.msg.body).toContain("CNG 12-3456");

    const rima = alert.contacts.find((x: { name: string }) => x.name === "Rima");
    const w = json(await new Client(env.app).get(`/api/watch/${watchToken(rima.watchUrl)}`)).view;
    expect(w.trip.vehicle).toBe("CNG 12-3456");
    expect(w.photos).toHaveLength(1);
    const seen = await env.app.inject({ method: "GET", url: `/api/watch/${watchToken(rima.watchUrl)}/photos/${w.photos[0].id}` });
    expect(seen.rawPayload.equals(JPEG)).toBe(true);

    const t = (await env.ctx.db.query("SELECT vehicle, vehicle_photo FROM trips WHERE id = $1", [trip.id])).rows[0];
    expect(t).toEqual({ vehicle: null, vehicle_photo: null });
    await c.post(`/api/alerts/${alert.id}/resolve`, { reason: "safe" });
  });
});

describe("following a trip", () => {
  const followToken = (url: string) => url.split("/f/")[1]!;
  const follow = (url: string) => new Client(env.app).get(`/api/follow/${followToken(url)}`);

  it("tells the people she picks, by notification or SMS, and shows them her trip live", async () => {
    const { c, ids } = await owner("01711400101", "Moumita");
    const log = env.ctx.sms.provider as LogProvider;
    log.sent.length = 0;
    env.ctx.push.sent.length = 0;
    const trip = json(
      await c.post("/api/trips", { minutes: 30, note: "CNG to Uttara", location: DHAKA, followers: [ids[0], ids[1]] }),
    ).trip;
    expect(trip.followers.map((f: { name: string; told: boolean }) => [f.name, f.told])).toEqual([
      ["Hasan", true],
      ["Rima", true],
    ]);
    // Rima has notifications: a push. Hasan doesn't: an SMS with his link.
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)?.msg.title).toBe("🧭 Moumita is on her way");
    const sms = log.sent.find((s) => s.text.includes("is on her way"));
    expect(sms?.text).toMatch(
      /^SafeMate: Moumita is on her way \(CNG to Uttara\), due by .+ Follow her: https:\/\/safemate\.test\/f\//,
    );

    const rima = trip.followers.find((f: { name: string }) => f.name === "Rima");
    let v = json(await follow(rima.url)).view;
    expect(v).toMatchObject({
      ownerName: "Moumita",
      contactName: "Rima",
      note: "CNG to Uttara",
      status: "on_the_way",
      alertUrl: null,
    });
    expect(v.lastLocation.lat).toBeCloseTo(DHAKA.lat);
    expect(
      json(await c.get("/api/trips/active")).trip.followers.find((f: { name: string }) => f.name === "Rima").openedAt,
    ).not.toBeNull();

    env.ctx.push.sent.length = 0;
    await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived" });
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)?.msg.title).toBe("✅ Moumita arrived safely");
    expect(log.sent.some((s) => s.text === "SafeMate: Moumita arrived safely.")).toBe(true);
    v = json(await follow(rima.url)).view;
    expect(v).toMatchObject({ status: "arrived", lastLocation: null, note: null });

    // the link closes a few hours after the trip
    await env.ctx.db.query("UPDATE trips SET ended_at = now() - interval '7 hours' WHERE id = $1", [trip.id]);
    expect((await follow(rima.url)).statusCode).toBe(404);
    expect((await new Client(env.app).get("/api/follow/not-a-token")).statusCode).toBe(404);
  });

  it("only her own people can follow, and nothing starts if one is not", async () => {
    const a = await owner("01711400102", "Shapla");
    const b = await owner("01711400103", "Keya");
    const res = await a.c.post("/api/trips", { minutes: 30, followers: [b.ids[0]] });
    expect(res.statusCode).toBe(400);
    expect(json(res).error).toBe("unknown_contact");
    expect(json(await a.c.get("/api/trips/active")).trip).toBeNull();
  });

  it("when she doesn't check in, followers see the alert and get its live page", async () => {
    const { c, ids } = await owner("01711400104", "Tisha");
    const trip = json(await c.post("/api/trips", { minutes: 15, followers: [ids[0]] })).trip;
    await runDueJobs(env);
    const v = json(await follow(trip.followers[0].url)).view;
    expect(v.status).toBe("alerted");
    expect(v.alertUrl).toMatch(/^https:\/\/safemate\.test\/a\//);
    const a = json(await c.get("/api/alerts/active")).alert;
    await c.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
  });

  it("after the duress PIN, followers are not told she arrived", async () => {
    const { c, ids } = await owner("01711400105", "Nipa");
    await c.put("/api/me/pin", { password: "correct horse 1", safePin: "2468", duressPin: "1357" });
    const trip = json(await c.post("/api/trips", { minutes: 30, followers: [ids[0]] })).trip;
    env.ctx.push.sent.length = 0;
    await c.post(`/api/trips/${trip.id}/end`, { reason: "arrived", pin: "1357" });
    const titles = env.ctx.push.sent.filter((p) => p.target === `contact:${ids[0]}`).map((p) => p.msg.title);
    expect(titles.some((t) => t.includes("arrived"))).toBe(false);
    expect(titles.some((t) => t.includes("may be forced"))).toBe(true);
    expect(json(await follow(trip.followers[0].url)).view.status).toBe("alerted");
    await c.post("/api/alerts/silent/end", { pin: "2468" });
  });
});

describe("live location sharing", () => {
  const follow = (url: string) => new Client(env.app).get(`/api/follow/${url.split("/f/")[1]}`);

  it("shows her chosen people where she is, then just ends at its time: no reminder, no alert", async () => {
    const { c, ids, userId } = await owner("01711400301", "Sumaiya");
    const log = env.ctx.sms.provider as LogProvider;
    log.sent.length = 0;
    env.ctx.push.sent.length = 0;
    // needs at least one person, and stays within 15 minutes to 8 hours
    expect((await c.post("/api/trips/share", { minutes: 60, followers: [] })).statusCode).toBe(400);
    expect((await c.post("/api/trips/share", { minutes: 600, followers: [ids[0]] })).statusCode).toBe(400);

    const trip = json(await c.post("/api/trips/share", { minutes: 60, location: DHAKA, followers: [ids[0], ids[1]] })).trip;
    expect(trip.kind).toBe("share");
    expect(trip.graceSec).toBe(0);
    expect(env.ctx.push.sent.find((p) => p.target === `contact:${ids[0]}`)?.msg.title).toBe("📍 Sumaiya is sharing her location");
    expect(log.sent.find((s) => s.text.includes("is sharing her location"))?.text).toMatch(
      /^SafeMate: Sumaiya is sharing her location with you until .+ See it: https:\/\/safemate\.test\/f\//,
    );
    // one at a time, like a safe trip
    expect((await c.post("/api/trips", { minutes: 30 })).statusCode).toBe(409);

    const rima = trip.followers.find((f: { name: string }) => f.name === "Rima");
    expect(json(await follow(rima.url)).view).toMatchObject({ kind: "share", status: "on_the_way" });
    // only one job, at its end
    const jobs = await env.ctx.db.query<{ kind: string }>("SELECT kind FROM jobs WHERE payload->>'tripId' = $1", [trip.id]);
    expect(jobs.rows.map((j) => j.kind)).toEqual(["share_end"]);

    env.ctx.push.sent.length = 0;
    await runJobsFor(trip.id, trip.dueAt);
    expect(json(await c.get("/api/trips/active")).trip).toBeNull();
    expect(json(await c.get("/api/alerts/active")).alert).toBeNull();
    expect(env.ctx.push.sent.filter((p) => p.target === `user:${userId}` || p.target.startsWith("contact:"))).toEqual([]);
    expect(json(await follow(rima.url)).view).toMatchObject({ status: "expired", lastLocation: null });
  });

  it("she can stop it early (with her PIN, if she has one)", async () => {
    const { c, ids } = await owner("01711400302", "Tania");
    const trip = json(await c.post("/api/trips/share", { minutes: 120, followers: [ids[0]] })).trip;
    expect(json(await c.post(`/api/trips/${trip.id}/extend`, { minutes: 60 })).trip.kind).toBe("share");
    expect((await c.post(`/api/trips/${trip.id}/end`, { reason: "cancelled" })).statusCode).toBe(200);
    expect(json(await follow(trip.followers[0].url)).view.status).toBe("cancelled");
  });
});

describe("I've arrived", () => {
  it("one tap tells the chosen people; those without notifications come back for an SMS; the choice is remembered", async () => {
    const { c, ids } = await owner("01711400401", "Mim");
    expect(json(await c.get("/api/me")).me.settings.arrivedTo).toEqual([]);
    expect((await c.post("/api/me/arrived", { to: [] })).statusCode).toBe(400);
    env.ctx.push.sent.length = 0;

    const r = json(await c.post("/api/me/arrived", { to: ids, remember: true }));
    expect(r.told).toEqual(["Rima"]);
    expect(r.sms).toEqual([{ name: "Hasan", phone: expect.stringMatching(/^\+8801713/) }]);
    const p = env.ctx.push.sent.find((x) => x.target === `contact:${ids[0]}`);
    expect(p?.msg.title).toBe("✅ Mim reached safely");
    expect(json(await c.get("/api/me")).me.settings.arrivedTo).toEqual(ids);

    // someone else's contact is never told
    const other = await owner("01711400402", "Other");
    expect((await c.post("/api/me/arrived", { to: [other.ids[0]] })).statusCode).toBe(400);
  });
});
