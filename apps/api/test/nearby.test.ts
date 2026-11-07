import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Nearby } from "../src/services/nearby.ts";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeAll(async () => {
  env = await setup();
});
afterAll(async () => {
  await env.close();
});

const OSM = {
  elements: [
    { type: "node", lat: 23.79, lon: 90.4, tags: { amenity: "police", name: "Far Thana" } },
    {
      type: "way",
      center: { lat: 23.781, lon: 90.401 },
      tags: { amenity: "police", name: "Gulshan Thana", phone: "+880 2-9881813; 01320-000000" },
    },
    { type: "node", lat: 23.785, lon: 90.405, tags: { amenity: "hospital", "name:en": "City Hospital", name: "সিটি হাসপাতাল" } },
    { type: "node", lat: 23.78, lon: 90.4, tags: { amenity: "hospital" } }, // no name: skipped
    { type: "node", lat: 23.78, lon: 90.4, tags: { amenity: "school", name: "Not this" } },
    { type: "node", lat: 23.7815, lon: 90.4012, tags: { amenity: "pharmacy", name: "Lazz Pharma" } },
  ],
};

function fakeFetch(answer: () => Response) {
  const calls: string[] = [];
  const fn = async (_url: string, init: RequestInit) => {
    calls.push(decodeURIComponent(String(init.body)));
    return answer();
  };
  return { fn, calls };
}

describe("nearby police and hospitals", () => {
  it("rounds her location before asking, sorts by distance, and caches the answer", async () => {
    const n = new Nearby("https://overpass.test/api");
    const f = fakeFetch(() => Response.json(OSM));
    n.fetchFn = f.fn;
    const places = await n.find(23.78123, 90.40077);
    expect(places.map((p) => p.name)).toEqual(["Gulshan Thana", "Far Thana", "City Hospital"]);
    expect(places[0]).toMatchObject({ kind: "police", lat: 23.781, lng: 90.401, phone: "+880 2-9881813" });
    expect(places[2]!.phone).toBeNull();
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toContain("23.78,90.4)");
    expect(f.calls[0]).not.toContain("23.78123");

    await n.find(23.7812, 90.4011); // same rounded point
    expect(f.calls).toHaveLength(1);
  });

  it("a failed lookup gives nothing and is tried again later", async () => {
    let ok = false;
    const n = new Nearby("https://overpass.test/api");
    const f = fakeFetch(() => (ok ? Response.json(OSM) : new Response("busy", { status: 429 })));
    n.fetchFn = f.fn;
    expect(await n.find(23.78, 90.4)).toEqual([]);
    ok = true;
    expect(await n.find(23.78, 90.4)).toHaveLength(3);
    expect(f.calls).toHaveLength(2);
  });

  it("her own map also has pharmacies; asks rounded, needs her login", async () => {
    const f = fakeFetch(() => Response.json(OSM));
    env.ctx.nearby.fetchFn = f.fn;
    const me = await registerUser(env.app, "01711800002", "Farha Islam");
    const res = json(await me.get("/api/nearby?lat=23.8104&lng=90.4125"));
    expect(res.enabled).toBe(true);
    expect(res.places.map((p: { kind: string }) => p.kind)).toEqual(["police", "police", "hospital", "pharmacy"]);
    expect(f.calls[0]).toContain("23.81,90.41)");
    expect(f.calls[0]).toContain("pharmacy");
    expect((await new Client(env.app).get("/api/nearby?lat=23.81&lng=90.41")).statusCode).toBe(401);
    expect((await me.get("/api/nearby?lat=abc&lng=90.41")).statusCode).toBe(400);
  });

  it("is off with no OVERPASS_URL", async () => {
    const n = new Nearby("");
    n.fetchFn = () => {
      throw new Error("must not be called");
    };
    expect(await n.find(23.78, 90.4)).toEqual([]);
  });

  it("the contact's page gets them only while the alert is open, from her location", async () => {
    const f = fakeFetch(() => Response.json(OSM));
    env.ctx.nearby.fetchFn = f.fn;
    const owner = await registerUser(env.app, "01711800001", "Farha Islam");
    await owner.post("/api/contacts", { name: "Rima", phone: "01711800011" });
    const a = json(
      await owner.post("/api/alerts", { source: "app_button", location: { lat: 23.7806, lng: 90.4074, accuracy: 10 } }),
    ).alert;
    const token = a.contacts[0].watchUrl.split("/a/")[1];
    const contact = new Client(env.app);
    const res = json(await contact.get(`/api/watch/${token}/nearby`));
    expect(res.places).toHaveLength(3);
    expect(f.calls[0]).toContain("23.78,90.41)");

    await owner.post(`/api/alerts/${a.id}/resolve`, { reason: "safe" });
    expect(json(await contact.get(`/api/watch/${token}/nearby`)).places).toEqual([]);
    expect((await contact.get(`/api/watch/${token}x/nearby`)).statusCode).toBe(404);
  });
});
