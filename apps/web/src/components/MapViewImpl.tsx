import type { LocationPoint } from "@safemate/shared/types";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

/**
 * Map with her path drawn as a red running stitch and the latest position.
 * Tiles come from the server's MAP_TILE_URL (OpenStreetMap by default; use a tile provider in production).
 */
const OSM = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A place shown with a coloured dot (e.g. a police station) and its name on tap. */
export interface MapMarker {
  lat: number;
  lng: number;
  color: string;
  label: string;
}
const NO_MARKERS: MapMarker[] = [];

export default function MapViewImpl({
  points,
  markers = NO_MARKERS,
  you = false,
  height = 260,
  label,
  tileUrl = OSM,
  attribution = "© OpenStreetMap",
}: {
  points: LocationPoint[];
  markers?: MapMarker[];
  /** the point is her, here and now (her own map): drawn in the brand colour */
  you?: boolean;
  height?: number;
  label: string;
  tileUrl?: string;
  attribution?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  // -1: not fitted yet; otherwise how many places the view was fitted with (places can arrive after her dot).
  const fitted = useRef(-1);

  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true, center: [23.78, 90.41], zoom: 13 });
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      // Stop any zoom still running first: removing a map mid-animation throws (_leaflet_pos).
      m.stop();
      m.remove();
      map.current = null;
      tiles.current = null;
      fitted.current = -1;
    };
  }, []);

  // Tile source can arrive after the map is created (config is fetched once per visit).
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    // Attribution is shown as HTML by Leaflet: escape the configured text.
    tiles.current = L.tileLayer(tileUrl, { maxZoom: 19, attribution: escapeHtml(attribution), referrerPolicy: "no-referrer" }).addTo(
      m,
    );
    tiles.current.bringToBack();
  }, [tileUrl, attribution]);

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    for (const mk of markers) {
      L.circleMarker([mk.lat, mk.lng], { radius: 8, color: "#fff", weight: 2, fillColor: mk.color, fillOpacity: 1 })
        .bindTooltip(escapeHtml(mk.label))
        .addTo(g);
    }
    if (points.length === 0) return;
    const latlngs = points.map((p) => L.latLng(p.lat, p.lng));
    const dot = you ? "#6C3CE9" : "#C62A35";
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: "#C62A35", weight: 4, dashArray: "8 7", lineCap: "round" }).addTo(g);
    }
    const last = points[points.length - 1]!;
    if (last.accuracy && last.accuracy > 15) {
      L.circle([last.lat, last.lng], { radius: last.accuracy, color: dot, weight: 1, fillOpacity: 0.08 }).addTo(g);
    }
    L.circleMarker([last.lat, last.lng], { radius: 9, color: "#fff", weight: 3, fillColor: dot, fillOpacity: 1 }).addTo(g);
    if (fitted.current === -1 || (fitted.current === 0 && markers.length > 0)) {
      const all = [...latlngs, ...markers.map((mk) => L.latLng(mk.lat, mk.lng))];
      if (all.length > 1) m.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 17, animate: false });
      else m.setView([last.lat, last.lng], 16, { animate: false });
      fitted.current = markers.length;
    } else {
      m.panTo([last.lat, last.lng], { animate: true });
    }
  }, [points, markers, you]);

  return (
    <div
      ref={box}
      role="img"
      aria-label={label}
      className="w-full overflow-hidden rounded-[var(--radius-soft)] border border-line"
      style={{ height }}
    />
  );
}
