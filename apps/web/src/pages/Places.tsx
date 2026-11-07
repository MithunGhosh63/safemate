import type { LocationInput } from "@safemate/shared"; // type only
import type { NearbyPlace } from "@safemate/shared/types";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { PhoneIcon, PinIcon } from "../components/Icons";
import { MapView, type MapMarker } from "../components/MapView";
import { Notice, Page, Spinner, buttonClasses } from "../components/ui";
import { get } from "../lib/api";
import { distanceM, getQuickLocation, type GeoState } from "../lib/geo";
import { useI18n } from "../lib/i18n";

type Kind = NearbyPlace["kind"];
const KINDS: Kind[] = ["police", "hospital", "pharmacy"];
const COLORS: Record<Kind, string> = { police: "#3182CE", hospital: "#DC3545", pharmacy: "#159B65" };
const BADGE: Record<Kind, string> = {
  police: "bg-info-wash text-info-ink",
  hospital: "bg-thread-wash text-thread-deep",
  pharmacy: "bg-leaf-wash text-leaf-ink",
};
const SEARCH: Record<Kind, string> = { police: "police station", hospital: "hospital", pharmacy: "pharmacy" };
const directions = (p: NearbyPlace) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/**
 * Safe places near her: police stations, hospitals and pharmacies (OpenStreetMap), closest first,
 * each one tap to call or to get directions. Her position is rounded to about 1 km on the server.
 */
export function Places() {
  const { s, f, locale } = useI18n();
  const [here, setHere] = useState<LocationInput | null>(null);
  const [geo, setGeo] = useState<GeoState>("idle");
  const [kind, setKind] = useState<Kind | "all">("all");

  const locate = async () => {
    setGeo("idle");
    const r = await getQuickLocation(10_000);
    setGeo(r.state);
    if (r.location) setHere(r.location);
  };
  useEffect(() => {
    void locate();
  }, []);

  const dot = useMemo(
    () => (here ? [{ lat: here.lat, lng: here.lng, accuracy: here.accuracy ?? null, recordedAt: new Date().toISOString() }] : []),
    [here],
  );

  // About 1 km steps, like the server: moving a few metres does not ask again.
  const area = here ? `${here.lat.toFixed(2)},${here.lng.toFixed(2)}` : null;
  const q = useQuery({
    queryKey: ["places", area],
    enabled: !!here,
    queryFn: () => get<{ enabled: boolean; places: NearbyPlace[] }>(`/nearby?lat=${here!.lat}&lng=${here!.lng}`),
    staleTime: 6 * 3600_000,
    retry: 1,
  });

  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const away = (p: NearbyPlace) => (here ? distanceM(here.lat, here.lng, p.lat, p.lng) : 0);
  const dist = (m: number) =>
    m < 1000 ? f(s.watch.distM, { n: num.format(Math.round(m / 10) * 10) }) : f(s.watch.distKm, { n: num.format(m / 1000) });
  const all = (q.data?.places ?? []).slice().sort((a, b) => away(a) - away(b));
  const shown = kind === "all" ? all : all.filter((p) => p.kind === kind);
  const label: Record<Kind, string> = { police: s.watch.police, hospital: s.watch.hospital, pharmacy: s.places.pharmacy };
  const short: Record<Kind, string> = {
    police: s.watch.policeShort,
    hospital: s.watch.hospitalShort,
    pharmacy: s.places.pharmacyShort,
  };
  const markers = useMemo<MapMarker[]>(
    () =>
      (q.data?.places ?? [])
        .filter((p) => kind === "all" || p.kind === kind)
        .map((p) => ({ lat: p.lat, lng: p.lng, color: COLORS[p.kind], label: p.name })),
    [q.data, kind],
  );
  // Google Maps search around her: always offered, and the only help where OpenStreetMap has no data.
  const search = (what: string) =>
    here
      ? `https://www.google.com/maps/search/${encodeURIComponent(what)}/@${here.lat.toFixed(5)},${here.lng.toFixed(5)},15z`
      : `https://www.google.com/maps/search/${encodeURIComponent(what)}`;

  return (
    <Page title={s.places.title} back>
      <p className="text-[15.5px] text-ink-2">{s.places.intro}</p>

      {geo === "denied" ? (
        <div className="mt-4">
          <Notice tone="warn">{s.places.denied}</Notice>
        </div>
      ) : geo === "unavailable" && !here ? (
        <div className="mt-4 flex flex-col gap-3">
          <Notice tone="warn">{s.places.unavailable}</Notice>
          <button type="button" onClick={() => void locate()} className={buttonClasses("outline", "sm")}>
            {s.places.tryAgain}
          </button>
        </div>
      ) : !here ? (
        <div className="mt-4 flex items-center gap-3 text-[15px] text-muted">
          <Spinner />
          {s.places.locating}
        </div>
      ) : null}

      {here ? (
        <div className="mt-4">
          <MapView points={dot} markers={markers} you height={280} label={s.places.mapLabel} />
        </div>
      ) : null}

      {here ? (
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={s.places.filter}>
          {(["all", ...KINDS] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={`h-10 rounded-full px-4 text-[14.5px] font-semibold ${
                kind === k ? "bg-brand text-white" : "border border-line bg-card text-ink-2"
              }`}
            >
              {k === "all" ? s.places.all : s.places.kinds[k]}
            </button>
          ))}
        </div>
      ) : null}

      {q.isPending && here ? (
        <div className="mt-4">
          <Spinner />
        </div>
      ) : q.data && !q.data.enabled ? (
        <div className="mt-4">
          <Notice tone="info">{s.places.off}</Notice>
        </div>
      ) : here && q.data && shown.length === 0 ? (
        <p className="mt-4 text-[15px] text-ink-2">{s.places.none}</p>
      ) : null}

      {shown.length ? (
        <ul className="mt-4 flex flex-col gap-2.5">
          {shown.map((p) => (
            <li key={`${p.kind}-${p.lat}-${p.lng}`} className="surface flex items-center gap-3 px-3.5 py-3">
              <span
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-[14px] font-bold ${BADGE[p.kind]}`}
                aria-hidden="true"
              >
                {short[p.kind]}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[16px] font-semibold">{p.name}</p>
                <p className="text-[14px] text-muted">
                  {label[p.kind]}, {dist(away(p))}
                </p>
              </div>
              {p.phone ? (
                <a
                  href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line text-ink"
                  aria-label={f(s.watch.callPlace, { name: p.name })}
                >
                  <PhoneIcon size={18} />
                </a>
              ) : null}
              <a
                href={directions(p)}
                target="_blank"
                rel="noreferrer noopener"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand text-white"
                aria-label={f(s.watch.directionsTo, { name: p.name })}
              >
                <PinIcon size={18} />
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      <h2 className="mt-5 text-[15px] font-semibold text-ink-2">{s.places.searchTitle}</h2>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {KINDS.map((k) => (
          <a
            key={k}
            href={search(SEARCH[k])}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={f(s.places.searchOn, { what: s.places.kinds[k] })}
            className={buttonClasses("outline", "sm")}
          >
            {s.places.kinds[k]}
          </a>
        ))}
      </div>
      {shown.length ? <p className="mt-2 text-[13px] text-muted">{s.places.note}</p> : null}
    </Page>
  );
}
