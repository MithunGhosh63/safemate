import type {
  AlertDetail,
  AlertSummary,
  CheckinToday,
  Contact,
  Device,
  Me,
  MyLocate,
  PublicConfig,
  Trip,
} from "@safemate/shared/types";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { ApiError, get } from "./api";
import {
  isUnreachable,
  offlineContacts,
  offlineMe,
  offlineTrip,
  saveContactsOffline,
  saveMeOffline,
  saveTripOffline,
} from "./offline";

export const queryClient = new QueryClient({
  defaultOptions: {
    // "always": never pause while the browser says offline. SOS must try at once and fall back
    // to SMS, and the app must open from what the phone remembers, instead of waiting.
    mutations: { networkMode: "always" },
    queries: {
      networkMode: "always",
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && navigator.onLine && count < 2,
      refetchOnWindowFocus: true,
    },
  },
});

export const keys = {
  me: ["me"] as const,
  contacts: ["contacts"] as const,
  devices: ["devices"] as const,
  alerts: ["alerts"] as const,
  active: ["alerts", "active"] as const,
  alert: (id: string) => ["alerts", id] as const,
  trip: ["trip"] as const,
  locate: ["locate"] as const,
  checkin: ["checkin"] as const,
};

// Keep this phone's offline copy in step with every change, however it happened
// (login and settings write the cache directly, not through a fetch).
queryClient.getQueryCache().subscribe((e) => {
  if (e.type !== "updated" || e.action.type !== "success") return;
  const [k, sub] = e.query.queryKey as readonly unknown[];
  if (k === "me" && sub === undefined) saveMeOffline((e.query.state.data as Me | null | undefined) ?? null);
  if (k === "contacts" && sub === undefined && Array.isArray(e.query.state.data)) {
    saveContactsOffline(e.query.state.data as Contact[]);
  }
  if (k === "trip") saveTripOffline((e.query.state.data as Trip | null | undefined) ?? null);
});

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return (await get<{ me: Me }>("/me")).me;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        // No internet: open the app with what this phone remembers, so SOS still works.
        const saved = isUnreachable(err) ? offlineMe() : null;
        if (saved) return saved;
        throw err;
      }
    },
    staleTime: 60_000,
  });
}

export function useContacts() {
  return useQuery({
    queryKey: keys.contacts,
    queryFn: async () => {
      try {
        return (await get<{ contacts: Contact[] }>("/contacts")).contacts;
      } catch (err) {
        const saved = isUnreachable(err) ? offlineContacts() : null;
        if (saved) {
          return saved.map((c): Contact => ({
            ...c,
            relation: "other",
            pushEnabled: false,
            acceptedAt: null,
            phoneCheck: null,
            createdAt: "",
          }));
        }
        throw err;
      }
    },
  });
}

export function useDevices() {
  return useQuery({
    queryKey: keys.devices,
    queryFn: async () => get<{ devices: Device[]; apiBase: string }>("/devices"),
  });
}

export function useActiveAlert() {
  return useQuery({
    queryKey: keys.active,
    queryFn: async () => (await get<{ alert: AlertDetail | null }>("/alerts/active")).alert,
    // The stream pushes changes; this is only a safety net if the stream drops.
    refetchInterval: (q) => (q.state.data ? 20_000 : 60_000),
  });
}

/** Her safe trip, if one is on. Without internet, the copy on this phone keeps the countdown going. */
/** "Where are you?": open asks from her people, and who she is sharing her location with now. */
export function useLocate() {
  return useQuery({
    queryKey: keys.locate,
    queryFn: () => get<MyLocate>("/locate"),
    refetchInterval: (q) => (q.state.data?.sharing.length ? 60_000 : false),
  });
}

export function useActiveTrip() {
  return useQuery({
    queryKey: keys.trip,
    queryFn: async () => {
      try {
        return (await get<{ trip: Trip | null }>("/trips/active")).trip;
      } catch (err) {
        const saved = isUnreachable(err) ? offlineTrip() : null;
        if (saved) return saved;
        throw err;
      }
    },
    refetchInterval: (q) => (q.state.data ? 30_000 : false),
  });
}

export function useAlerts() {
  return useQuery({ queryKey: keys.alerts, queryFn: async () => (await get<{ alerts: AlertSummary[] }>("/alerts")).alerts });
}

export function useAlert(id: string) {
  return useQuery({ queryKey: keys.alert(id), queryFn: async () => (await get<{ alert: AlertDetail }>(`/alerts/${id}`)).alert });
}

/** Where to go right after logging in or signing up (read by the guest-only route guard). */
export const afterAuth = { path: "/" };

/** Server settings the app needs before login (map tiles). Fetched once per visit. */
export function usePublicConfig() {
  return useQuery({
    queryKey: ["config"],
    queryFn: async () => get<PublicConfig>("/config"),
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** Today's daily check-in (null when she hasn't turned it on). */
export function useCheckinToday(enabled: boolean) {
  return useQuery({
    queryKey: keys.checkin,
    enabled,
    queryFn: async () => (await get<{ today: CheckinToday | null }>("/checkins/today")).today,
    refetchInterval: (q) => (q.state.data?.state === "waiting" || q.state.data?.state === "upcoming" ? 60_000 : false),
  });
}
