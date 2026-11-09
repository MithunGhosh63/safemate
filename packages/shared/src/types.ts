import type { AckType, Language } from "./constants.ts";

export type AlertStatus = "active" | "acknowledged" | "resolved";
export type AlertSource =
  "device_button" | "device_motion" | "device_test" | "app_button" | "app_test" | "trip_timer" | "daily_checkin";

/** A message between her and her people while an alert or a safe trip is on. */
export interface ChatMessage {
  id: string;
  /** written by whoever is looking */
  mine: boolean;
  /** written by her (not by one of her people) */
  her: boolean;
  name: string;
  body: string;
  at: string;
}

export interface ChatView {
  messages: ChatMessage[];
  /** false once the alert or trip has ended (or during a duress alert): read-only */
  open: boolean;
}

/** Daily check-in settings (off until she turns it on). */
export interface CheckinSettings {
  on: boolean;
  /** "22:00", Bangladesh time */
  time: string;
  /** days of the week, 0 = Sunday */
  days: number[];
}

/**
 * Today's check-in, for the home screen.
 * none: not a check-in day · upcoming: later today · skipped: "not today" · waiting: asked, no answer yet ·
 * done: she answered · alerted: no answer, her people were told · unreached: her phone could not be reached.
 */
export interface CheckinToday {
  state: "none" | "upcoming" | "skipped" | "waiting" | "done" | "alerted" | "unreached";
  /** today's check-in time */
  at: string;
  /** while waiting: her people are alerted at this time */
  dueAt: string | null;
  canSnooze: boolean;
}
export type ResolveReason = "safe" | "false_alarm";

export interface UserSettings {
  escalateAfterSec: number;
  initialNotifyCount: number;
  /** record sound as evidence while an alert is on (her phone, opt-in) */
  recordAudio: boolean;
  /** show the safety score on Home (on unless she hides it) */
  showSafetyScore: boolean;
  /** who "I've arrived" tells with one tap (empty until she picks) */
  arrivedTo: string[];
}

/** "I've arrived": who got the notification, and who has none (her phone offers an SMS). */
export interface ArrivedResult {
  told: string[];
  sms: { name: string; phone: string }[];
}

/** A sound clip her phone recorded during an alert. */
export interface AudioClip {
  id: string;
  seq: number;
  at: string;
  durationMs: number;
}

export interface Me {
  id: string;
  name: string;
  phone: string;
  language: Language;
  settings: UserSettings;
  /** an alert PIN (and duress PIN) is set */
  pinSet: boolean;
  /** her chosen name for SMS (English letters), if any */
  smsName: string | null;
  /** she proved the number is hers with an SMS code */
  phoneVerified: boolean;
  /** at least one of her own phones/browsers gets notifications */
  pushEnabled: boolean;
  /** her most recent test alert (app or device), for the safety check */
  lastTestAt: string | null;
  /** when she made her current recovery code (null: none) */
  recoveryCreatedAt: string | null;
  /** runs this server (ADMIN_PHONES): sees the admin page */
  isAdmin: boolean;
  checkin: CheckinSettings;
  createdAt: string;
}

export interface Contact {
  id: string;
  name: string;
  phone: string;
  relation: string;
  priority: number;
  /** contact opened their invite link and turned on notifications */
  pushEnabled: boolean;
  acceptedAt: string | null;
  /** what the contact said about the saved number on their invite page */
  phoneCheck: "ok" | "wrong" | null;
  createdAt: string;
}

export interface Device {
  id: string;
  name: string;
  batteryPct: number | null;
  firmware: string | null;
  lastSeenAt: string | null;
  createdAt: string;
}

/** Returned only once, when a device is created. */
export interface DeviceCredentials {
  device: Device;
  deviceId: string;
  deviceSecret: string;
}

export interface LocationPoint {
  lat: number;
  lng: number;
  accuracy: number | null;
  recordedAt: string;
}

export interface AlertContactState {
  contactId: string;
  name: string;
  /** shown to the owner only, so she can text them from her phone */
  phone: string;
  relation: string;
  notifiedAt: string | null;
  openedAt: string | null;
  ackType: AckType | null;
  ackAt: string | null;
  /** SMS from her device, or she opened her SMS app for this person */
  smsAt: string | null;
  /** who sent the first SMS: her Guard, the SafeMate server, or her own phone */
  smsBy: "device" | "server" | "phone" | null;
  /** the contact turned on browser notifications */
  pushEnabled: boolean;
  /** where this contact is, if they said "I'm coming" and chose to share it (owner only, while open) */
  helperLocation: LocationPoint | null;
  /** this contact's live link, while the alert is open (owner only) */
  watchUrl: string | null;
}

export interface AlertEvent {
  id: number;
  type: string;
  at: string;
  data: Record<string, unknown>;
}

export interface AlertSummary {
  id: string;
  status: AlertStatus;
  source: AlertSource;
  startedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  resolveReason: ResolveReason | null;
  deviceName: string | null;
  batteryPct: number | null;
  lastLocation: LocationPoint | null;
  escalationLevel: number;
}

export interface AlertPhoto {
  id: string;
  at: string;
  bytes: number;
}

export interface AlertDetail extends AlertSummary {
  audio: AudioClip[];
  photos: AlertPhoto[];
  locations: LocationPoint[];
  contacts: AlertContactState[];
  events: AlertEvent[];
}

/** What a trusted contact sees on the watch page. */
export interface WatchView {
  alertId: string;
  ownerName: string;
  ownerPhone: string;
  contactName: string;
  status: AlertStatus;
  isTest: boolean;
  startedAt: string;
  resolvedAt: string | null;
  resolveReason: ResolveReason | null;
  batteryPct: number | null;
  /** hidden once the alert is resolved */
  locations: LocationPoint[];
  lastLocation: LocationPoint | null;
  myAck: AckType | null;
  helpers: { name: string; ackType: AckType; at: string }[];
  /** she entered her duress PIN: her phone shows the alert as ended, but she may be forced */
  duress: boolean;
  /** she has an alert PIN but the alert was ended with her account password: ask her people to check on her */
  endedByPassword: boolean;
  /** the alert came from a safe trip she did not check in from */
  trip: TripInfo | null;
  /** the alert came from her daily check-in: the time she didn't answer at */
  checkinMissedAt: string | null;
  /** sound from her phone; hidden once the alert is resolved, like her location */
  audio: AudioClip[];
  /** photos she took, while the alert is open */
  photos: AlertPhoto[];
}

export type TripEndReason = "arrived" | "cancelled" | "alerted";

/** What contacts see about the trip behind an alert. */
export interface TripInfo {
  note: string | null;
  /** the vehicle she is in (number), if she gave it */
  vehicle: string | null;
  startedAt: string;
  dueAt: string;
}

/** Her safe trip: if she has not checked in by `dueAt` plus `graceSec`, her people are alerted. */
/** "trip": a safe trip with a check-in time; "share": live location only, it just ends at its time */
export type TripKind = "trip" | "share";

export interface Trip extends TripInfo {
  id: string;
  kind: TripKind;
  graceSec: number;
  extendCount: number;
  lastLocation: LocationPoint | null;
  /** people she lets follow the trip live */
  followers: TripFollower[];
  /** she added a photo of the number plate */
  vehiclePhoto: boolean;
}

export interface TripFollower {
  contactId: string;
  name: string;
  /** their follow link (only she sees it, to send it herself) */
  url: string;
  /** told by notification or SMS already */
  told: boolean;
  openedAt: string | null;
}

export type TripFollowStatus = "on_the_way" | "overdue" | "arrived" | "cancelled" | "alerted" | "expired";

/** What a follower sees. */
export interface TripFollowView {
  kind: TripKind;
  ownerName: string;
  ownerPhone: string;
  contactName: string;
  note: string | null;
  vehicle: string | null;
  /** a photo of the number plate: GET /api/follow/:token/photo (while the trip is on) */
  vehiclePhoto: boolean;
  startedAt: string;
  dueAt: string;
  status: TripFollowStatus;
  endedAt: string | null;
  /** only while the trip is on */
  lastLocation: LocationPoint | null;
  /** when the trip became an alert: this follower's live alert page, if they are on it */
  alertUrl: string | null;
}

/** Settings the web app needs before login (map tiles, push key). */
export interface PublicConfig {
  tileUrl: string;
  tileAttribution: string;
  pushPublicKey: string | null;
  /** the server can send SMS (password reset, phone check, invites) */
  smsEnabled: boolean;
  /** for questions and data requests (privacy and terms pages) */
  supportEmail: string | null;
}

export interface InviteView {
  ownerName: string;
  contactName: string;
  acceptedAt: string | null;
  pushEnabled: boolean;
  /** the number she saved for them, partly hidden ("01711-•••678"), to confirm */
  phoneHint: string;
  phoneCheck: "ok" | "wrong" | null;
}

export interface ApiErrorBody {
  error: string;
  message?: string;
  fields?: Record<string, string>;
}

/** "Where are you?" — one of her people asked (her side). */
export interface LocateRequest {
  id: string;
  contactName: string;
  askedAt: string;
}

/** She is sharing her location with one person for a few minutes (her side). */
export interface LocateShare {
  id: string;
  contactName: string;
  until: string;
}

export interface MyLocate {
  requests: LocateRequest[];
  sharing: LocateShare[];
}

/** What the person who asked sees. Never shows whether she said "not now". */
export interface LocateView {
  /** when they last asked, if within the last hour or while she shares */
  askedAt: string | null;
  /** they can ask again from this time (null: now) */
  nextAskAt: string | null;
  sharedUntil: string | null;
  location: LocationPoint | null;
}

/** A police station or hospital near her last location (OpenStreetMap), for the contact's alert page. */
export interface NearbyPlace {
  kind: "police" | "hospital" | "pharmacy";
  name: string;
  lat: number;
  lng: number;
  phone: string | null;
}

/** One place where she is signed in (Settings → "Where you're signed in"). */
export interface SignedInSession {
  id: string;
  /** "Chrome", "Samsung Internet"… null when unknown */
  browser: string | null;
  /** "Android", "iPhone", "Windows"… null when unknown */
  os: string | null;
  signedInAt: string;
  lastActiveAt: string;
  /** the browser asking */
  current: boolean;
}

/** The operator's page: counts only, nobody's name, number or location. */
export interface AdminStats {
  at: string;
  users: { total: number; new7: number; active7: number; withPeople: number; withPush: number };
  contacts: { total: number; reachable: number };
  alerts: {
    real7: number;
    test7: number;
    trip7: number;
    device7: number;
    open: number;
    answered7: number;
    medianAnswerSec: number | null;
  };
  use: { trips7: number; asks7: number; devices: number; audioAlerts7: number };
  server: {
    upSec: number;
    lateJobs: number;
    dbBytes: number;
    pushOn: boolean;
    smsOn: boolean;
    smsToday: number;
    smsDailyLimit: number;
    backupsOn: boolean;
    lastBackup: { ok: boolean; at: string; file?: string; bytes?: number; error?: string } | null;
  };
  /** problems the app hit on phones */
  errors: { last24h: number; rows: ClientErrorRow[] };
}

export interface ClientErrorRow {
  kind: "crash" | "error" | "promise";
  message: string;
  stack: string | null;
  path: string | null;
  browser: string | null;
  os: string | null;
  count: number;
  lastAt: string;
}

// ---------------------------------------------------------------------------
// Feed: anonymous stories
// ---------------------------------------------------------------------------

export type FeedCategory = "street" | "transport" | "online" | "work" | "other";
export type FeedWhen = "today" | "week" | "earlier";
export type FeedReaction = "support" | "metoo" | "brave";
export type FeedRejectReason = "personal_info" | "face" | "off_topic" | "other";
/** pending: waiting for an admin; hidden: reported by several people, waiting for an admin */
export type FeedPostStatus = "pending" | "published" | "rejected" | "hidden";

export interface FeedPost {
  id: string;
  category: FeedCategory;
  body: string;
  area: string | null;
  happened: FeedWhen;
  /** GET /api/feed/posts/:id/photo */
  photo: boolean;
  /** when it appeared on the feed (or was sent, while pending) */
  at: string;
  reactions: Record<FeedReaction, number>;
  /** the reactions of the person looking */
  mine: FeedReaction[];
  comments: number;
  /** she wrote it (only she is told) */
  own: boolean;
  status: FeedPostStatus;
  rejectReason: FeedRejectReason | null;
}

export interface FeedComment {
  id: string;
  postId: string;
  body: string;
  at: string;
  own: boolean;
  /** written by the person who wrote the post */
  byAuthor: boolean;
}

export interface FeedPage {
  posts: FeedPost[];
  /** pass as ?before= for the next page */
  next: string | null;
}

/** The admin's review page. No author is shown here either. */
export interface AdminFeed {
  pending: FeedPost[];
  hiddenPosts: (FeedPost & { reports: number })[];
  hiddenComments: (FeedComment & { reports: number })[];
}
