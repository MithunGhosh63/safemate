import type { NearbyPlace } from "@safemate/shared";

/**
 * Police stations, hospitals and pharmacies near a point, from OpenStreetMap (Overpass API).
 * Privacy: the point is rounded to about 1 km before it leaves the server, and answers are
 * cached for a day per rounded point, so the same area is asked for at most once a day.
 * A failed lookup returns [] and is not cached (it is tried again next time).
 */
const RADIUS_M = 6000;
const PER_KIND = 3;
type Kind = NearbyPlace["kind"];
type Found = NearbyPlace & { d: number };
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
  private cache = new Map<string, { at: number; places: Found[] }>();
  private inFlight = new Map<string, Promise<Found[]>>();

  constructor(
    private url: string,
    private log: (msg: string) => void = () => {},
    /** replaced in tests */
    public fetchFn: Fetch = (u, i) => fetch(u, i),
  ) {}

  get enabled(): boolean {
    return !!this.url;
  }

  /** The closest few of each kind (sorted by distance from the rounded point). */
  async find(lat: number, lng: number, kinds: Kind[] = ["police", "hospital"], perKind = PER_KIND): Promise<NearbyPlace[]> {
    const all = await this.all(lat, lng);
    return kinds.flatMap((k) => all.filter((p) => p.kind === k).slice(0, perKind)).map(({ d: _d, ...p }) => p);
  }

  private async all(lat: number, lng: number): Promise<Found[]> {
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

  private async lookup(lat: number, lng: number): Promise<Found[]> {
    const around = `(around:${RADIUS_M},${lat},${lng})`;
    const query = `[out:json][timeout:10];(nwr["amenity"="police"]${around};nwr["amenity"="hospital"]${around};nwr["amenity"="pharmacy"]${around};);out center tags 150;`;
    const res = await this.fetchFn(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "SafeMate (women's safety app)" },
      body: new URLSearchParams({ data: query }).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`overpass ${res.status}`);
    const body = (await res.json()) as { elements?: OsmElement[] };
    const places: Found[] = [];
    for (const el of body.elements ?? []) {
      const t = el.tags ?? {};
      const kind: Kind | null = t.amenity === "police" || t.amenity === "hospital" || t.amenity === "pharmacy" ? t.amenity : null;
      const pLat = el.lat ?? el.center?.lat;
      const pLng = el.lon ?? el.center?.lon;
      const name = t["name:en"] || t.name || t["name:bn"];
      if (!kind || pLat === undefined || pLng === undefined || !name) continue;
      const phone = (t.phone || t["contact:phone"] || "").split(";")[0]!.trim() || null;
      places.push({ kind, name: name.slice(0, 80), lat: pLat, lng: pLng, phone, d: distanceM(lat, lng, pLat, pLng) });
    }
    places.sort((a, b) => a.d - b.d);
    return places;
  }
}

export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371_000 * Math.asin(Math.sqrt(a));
}
