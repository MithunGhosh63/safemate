/** Plain values shared by the server and the web app (no zod here, so the web bundle stays small). */
export const LANGUAGES = ["bn", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export const RELATIONS = ["family", "friend", "partner", "colleague", "security", "other"] as const;
export type Relation = (typeof RELATIONS)[number];

export const ACK_TYPES = ["coming", "cant_help"] as const;
export type AckType = (typeof ACK_TYPES)[number];

/** Contacts are warned once when her battery drops to this level during an alert. */
export const LOW_BATTERY_PCT = 15;

/** Safe trip: how long she can set, and how long after the time she has to check in before her people are alerted. */
export const TRIP_MINUTES_MIN = 5;
export const TRIP_MINUTES_MAX = 240;
/** a trip can be extended, but never past this long after it started */
export const TRIP_MAX_HOURS = 12;
export const TRIP_GRACE_SEC = 300;
export const TRIP_NOTE_MAX = 60;
/** live location sharing: 15 minutes to 8 hours */
export const SHARE_MINUTES_MIN = 15;
export const SHARE_MINUTES_MAX = 480;

/** Daily check-in: minutes she has to answer, and how often she can say "30 min later". */
export const CHECKIN_ANSWER_MIN = 30;
export const CHECKIN_MAX_SNOOZES = 2;

/** "Where are you?": how long her location is shared, and how often one person may ask */
export const LOCATE_SHARE_MIN = 15;
export const LOCATE_ASK_GAP_MIN = 60;
