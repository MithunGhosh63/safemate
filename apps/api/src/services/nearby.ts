import type { NearbyPlace } from "@safemate/shared";

/**
 * Police stations and hospitals near a point, from OpenStreetMap (Overpass API).
 * Privacy: the point is rounded to about 1 km before it leaves the server, and answers are
 * cached for a day per rounded point, so the same area is asked for at most once a day.
 * A failed lookup returns [] and is not cached (it is tried again next time).
 */
const RADIUS_M = 6000;
const PER_KIND = 3;
const TTL_MS = 24 * 3600_000;
const MAX_CACHED = 500;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface OsmElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export class Nearby {
  private cache = new Map<string, { at: number; places: NearbyPlace[] }>();
  private inFlight = new Map<string, Promise<NearbyPlace[]>>();

  constructor(
    private url: string,
    private log: (msg: string) => void = () => {},
    /** replaced in tests */
    public fetchFn: Fetch = (u, i) => fetch(u, i),
  ) {}

  get enabled(): boolean {
    return !!this.url;
  }

  async find(lat: number, lng: number): Promise<NearbyPlace[]> {
    if (!this.url) return [];
    const rLat = Math.round(lat * 100) / 100;
    const rLng = Math.round(lng * 100) / 100;
    const key = `${rLat.toFixed(2)},${rLng.toFixed(2)}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.places;
    // Several contacts opening the page at once share one lookup.
    let p = this.inFlight.get(key);
    if (!p) {
      p = this.lookup(rLat, rLng)
        .then((places) => {
          if (this.cache.size >= MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(key, { at: Date.now(), places });
          return places;
        })
        .catch((err: Error) => {
          this.log(`nearby lookup failed: ${err.message}`);
          return [];
        })
        .finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, p);
    }
    return p;
  }

  private async lookup(lat: number, lng: number): Promise<NearbyPlace[]> {
    const around = `(around:${RADIUS_M},${lat},${lng})`;
    const query = `[out:json][timeout:10];(nwr["amenity"="police"]${around};nwr["amenity"="hospital"]${around};);out center tags 60;`;
    const res = await this.fetchFn(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "SafeMate (women's safety app)" },
      body: new URLSearchParams({ data: query }).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`overpass ${res.status}`);
    const body = (await res.json()) as { elements?: OsmElement[] };
    const places: (NearbyPlace & { d: number })[] = [];
    for (const el of body.elements ?? []) {
      const t = el.tags ?? {};
      const kind = t.amenity === "police" ? "police" : t.amenity === "hospital" ? "hospital" : null;
      const pLat = el.lat ?? el.center?.lat;
      const pLng = el.lon ?? el.center?.lon;
      const name = t["name:en"] || t.name || t["name:bn"];
      if (!kind || pLat === undefined || pLng === undefined || !name) continue;
      const phone = (t.phone || t["contact:phone"] || "").split(";")[0]!.trim() || null;
      places.push({ kind, name: name.slice(0, 80), lat: pLat, lng: pLng, phone, d: distanceM(lat, lng, pLat, pLng) });
    }
    places.sort((a, b) => a.d - b.d);
    const pick = (k: NearbyPlace["kind"]) => places.filter((p) => p.kind === k).slice(0, PER_KIND);
    return [...pick("police"), ...pick("hospital")].map(({ d: _d, ...p }) => p);
  }
}

export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371_000 * Math.asin(Math.sqrt(a));
}
