import type { LocationPoint, NearbyPlace } from "@safemate/shared/types";
import { useQuery } from "@tanstack/react-query";
import { get } from "../lib/api";
import { distanceM } from "../lib/geo";
import { useI18n } from "../lib/i18n";
import { PhoneIcon, PinIcon } from "./Icons";

const directions = (p: NearbyPlace) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/** Contact's alert page: the closest police stations and hospitals to her last location. */
export function NearbyHelp({ token, last }: { token: string; last: LocationPoint }) {
  const { s, f, locale } = useI18n();
  // About 1 km steps, like the server: moving a few metres does not ask again.
  const area = `${last.lat.toFixed(2)},${last.lng.toFixed(2)}`;
  const q = useQuery({
    queryKey: ["watch", token, "nearby", area],
    queryFn: async () => (await get<{ places: NearbyPlace[] }>(`/watch/${token}/nearby`)).places,
    staleTime: Infinity,
    retry: 1,
  });
  const places = q.data ?? [];
  if (!places.length) return null;
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const dist = (p: NearbyPlace) => {
    const m = distanceM(last.lat, last.lng, p.lat, p.lng);
    return m < 1000 ? f(s.watch.distM, { n: num.format(Math.round(m / 10) * 10) }) : f(s.watch.distKm, { n: num.format(m / 1000) });
  };

  return (
    <section className="mt-6" aria-labelledby="nearby-h">
      <h2 id="nearby-h" className="mb-2 text-[17px] font-semibold">
        {s.watch.nearbyTitle}
      </h2>
      <ul className="flex flex-col gap-2.5">
        {places.map((p) => (
          <li key={`${p.kind}-${p.lat}-${p.lng}`} className="surface flex items-center gap-3 px-3.5 py-3">
            <span
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-[14px] font-bold ${
                p.kind === "police" ? "bg-[#e6e8fb] text-[#2b3486]" : "bg-thread-wash text-thread-deep"
              }`}
              aria-hidden="true"
            >
              {p.kind === "police" ? s.watch.policeShort : s.watch.hospitalShort}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[16px] font-semibold">{p.name}</p>
              <p className="text-[14px] text-muted">
                {p.kind === "police" ? s.watch.police : s.watch.hospital}, {dist(p)}
              </p>
            </div>
            {p.phone ? (
              <a
                href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-line text-ink"
                aria-label={f(s.watch.callPlace, { name: p.name })}
              >
                <PhoneIcon size={18} />
              </a>
            ) : null}
            <a
              href={directions(p)}
              target="_blank"
              rel="noreferrer noopener"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink text-white"
              aria-label={f(s.watch.directionsTo, { name: p.name })}
            >
              <PinIcon size={18} />
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[13px] text-muted">{s.watch.nearbyNote}</p>
    </section>
  );
}
