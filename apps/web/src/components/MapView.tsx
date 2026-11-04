import type { LocationPoint } from "@safemate/shared/types";
import { lazy, Suspense } from "react";
import { usePublicConfig } from "../lib/queries";

// Leaflet is ~150 KB, so it is only downloaded when a map is actually shown.
const Impl = lazy(() => import("./MapViewImpl"));

export function MapView(props: { points: LocationPoint[]; height?: number; label: string }) {
  const h = props.height ?? 260;
  const config = usePublicConfig();
  const blank = <div className="w-full rounded-[var(--radius-soft)] border border-line bg-[#e9ebf3]" style={{ height: h }} />;
  // Wait for the tile settings (one small request) so the wrong tiles are never fetched first.
  if (config.isPending) return blank;
  return (
    <Suspense fallback={blank}>
      <Impl {...props} tileUrl={config.data?.tileUrl} attribution={config.data?.tileAttribution} />
    </Suspense>
  );
}
