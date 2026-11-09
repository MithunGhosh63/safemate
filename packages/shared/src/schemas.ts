import { z } from "zod";
import {
  ACK_TYPES,
  LANGUAGES,
  LOW_BATTERY_PCT,
  RELATIONS,
  SHARE_MINUTES_MAX,
  SHARE_MINUTES_MIN,
  TRIP_MINUTES_MAX,
  TRIP_MINUTES_MIN,
  TRIP_NOTE_MAX,
  FEED_AREA_MAX,
  FEED_BODY_MAX,
  FEED_BODY_MIN,
  FEED_CATEGORIES,
  FEED_COMMENT_MAX,
  FEED_REACTIONS,
  FEED_REJECT_REASONS,
  FEED_WHEN,
} from "./constants.ts";
import { normalizeBdPhone } from "./phone.ts";
import { SMS_NAME_RE } from "./text.ts";

export { ACK_TYPES, LANGUAGES, LOW_BATTERY_PCT, RELATIONS };
export {
  CHECKIN_ANSWER_MIN,
  CHECKIN_MAX_SNOOZES,
  LOCATE_ASK_GAP_MIN,
  LOCATE_SHARE_MIN,
  TRIP_GRACE_SEC,
  TRIP_MAX_HOURS,
  TRIP_MINUTES_MAX,
  TRIP_MINUTES_MIN,
  TRIP_NOTE_MAX,
  FEED_AREA_MAX,
  FEED_BODY_MAX,
  FEED_BODY_MIN,
  FEED_CATEGORIES,
  FEED_COMMENT_MAX,
  FEED_HIDE_AFTER_REPORTS,
  FEED_REACTIONS,
  FEED_REJECT_REASONS,
  FEED_WHEN,
} from "./constants.ts";
export type { AckType, Language } from "./constants.ts";

export const bdPhone = z
  .string()
  .trim()
  .max(20)
  .transform((v, ctx) => {
    const n = normalizeBdPhone(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "invalid_phone" });
      return z.NEVER;
    }
    return n;
  });

export const personName = z.string().trim().min(1, "required").max(60, "too_long");
export const password = z.string().min(8, "password_too_short").max(128, "too_long");

export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
export const accuracy = z.number().min(0).max(100_000);
export const battery = z.number().int().min(0).max(100);

export const RegisterInput = z.object({
  name: personName,
  phone: bdPhone,
  password,
  language: z.enum(LANGUAGES).default("en"),
});
export type RegisterInput = z.infer<typeof RegisterInput>;

export const LoginInput = z.object({
  phone: bdPhone,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginInput>;

export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});

/** 6-digit code from an SMS. */
export const smsCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "code_format");

export const ResetRequestInput = z.object({ phone: bdPhone });
export const ResetConfirmInput = z.object({ phone: bdPhone, code: smsCode, newPassword: password });
/** Forgot password without SMS: the recovery code she wrote down ("ABCD-EFGH-JKMN-PQRS"). */
export const RecoverInput = z.object({ phone: bdPhone, code: z.string().trim().min(16).max(40), newPassword: password });
export const VerifyConfirmInput = z.object({ code: smsCode });

export const SettingsInput = z.object({
  name: personName.optional(),
  /** name for SMS in English letters; "" clears it */
  smsName: z
    .string()
    .trim()
    .max(24, "too_long")
    .refine((v) => v === "" || SMS_NAME_RE.test(v), "sms_name_letters")
    .optional(),
  language: z.enum(LANGUAGES).optional(),
  /** how long to wait for an acknowledgement before alerting the next contacts */
  escalateAfterSec: z.number().int().min(30).max(900).optional(),
  /** how many contacts get the first alert */
  initialNotifyCount: z.number().int().min(1).max(5).optional(),
  /** record sound as evidence during an alert */
  recordAudio: z.boolean().optional(),
  showSafetyScore: z.boolean().optional(),
});
export type SettingsInput = z.infer<typeof SettingsInput>;

export const MESSAGE_MAX = 300;
export const MessageInput = z.object({ body: z.string().trim().min(1, "required").max(MESSAGE_MAX, "too_long") });

export const CheckinSettingsInput = z.object({
  on: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time_format"),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
});
export type CheckinSettingsInput = z.infer<typeof CheckinSettingsInput>;

/** home: "I'm home" · later: ask again in 30 min · skip: "not today" · undo: take back "not today" */
export const CheckinAnswerInput = z.object({ answer: z.enum(["home", "later", "skip", "undo"]) });

export const ContactInput = z.object({
  name: personName,
  phone: bdPhone,
  relation: z.enum(RELATIONS).default("family"),
});
export type ContactInput = z.infer<typeof ContactInput>;

export const ContactUpdateInput = ContactInput.partial();

export const ContactOrderInput = z.object({
  ids: z.array(z.uuid()).min(1).max(20),
});

export const DeviceCreateInput = z.object({
  name: z.string().trim().min(1).max(40),
});

export const LocationInput = z.object({
  lat: latitude,
  lng: longitude,
  accuracy: accuracy.optional(),
  /** when the location was measured (ISO). Defaults to "now" on the server. */
  recordedAt: z.iso.datetime().optional(),
});
export type LocationInput = z.infer<typeof LocationInput>;

export const APP_ALERT_SOURCES = ["app_button", "app_test"] as const;

export const AppAlertStartInput = z.object({
  source: z.enum(APP_ALERT_SOURCES).default("app_button"),
  location: LocationInput.optional(),
  /** phone battery, where the browser reports it */
  battery: battery.optional(),
});

export const LocationBatchInput = z.object({
  locations: z.array(LocationInput).min(1).max(50),
  battery: battery.optional(),
});

/** Alert PIN: 4 to 6 digits. */
export const pin = z.string().regex(/^\d{4,6}$/, "pin_format");

export const PinSetInput = z
  .object({
    password: z.string().min(1).max(128),
    safePin: pin,
    duressPin: pin,
  })
  .refine((v) => v.safePin !== v.duressPin, { message: "pins_must_differ", path: ["duressPin"] });

export const PasswordConfirmInput = z.object({
  password: z.string().min(1).max(128),
});

export const RESOLVE_REASONS = ["safe", "false_alarm"] as const;
export const ResolveInput = z.object({
  reason: z.enum(RESOLVE_REASONS).default("safe"),
  /** needed when she has set an alert PIN */
  pin: z.string().max(12).optional(),
  /** account password works instead of a forgotten PIN */
  password: z.string().max(128).optional(),
});

/** Safe trip: "I'm going home, it takes 30 minutes". */
export const TripStartInput = z.object({
  minutes: z.number().int().min(TRIP_MINUTES_MIN).max(TRIP_MINUTES_MAX),
  note: z.string().trim().max(TRIP_NOTE_MAX).optional(),
  /** the vehicle's number ("Dhaka Metro Ka 11-2233"), if she wants */
  vehicle: z.string().trim().max(40).optional(),
  location: LocationInput.optional(),
  /** contacts who may follow the trip live (her own contact ids) */
  followers: z.array(z.uuid()).max(3).optional(),
});

/** Live location sharing: her chosen people see where she is until the time ends. Nobody is alerted. */
export const ShareStartInput = z.object({
  minutes: z.number().int().min(SHARE_MINUTES_MIN).max(SHARE_MINUTES_MAX),
  location: LocationInput.optional(),
  followers: z.array(z.uuid()).min(1).max(3),
});

export const TripExtendInput = z.object({
  minutes: z.number().int().min(TRIP_MINUTES_MIN).max(120),
});

export const TRIP_END_REASONS = ["arrived", "cancelled"] as const;
/** "I'm here" or "Cancel trip". With an alert PIN set, the PIN (or password) is needed. */
export const TripEndInput = z.object({
  reason: z.enum(TRIP_END_REASONS).default("arrived"),
  pin: z.string().max(12).optional(),
  password: z.string().max(128).optional(),
});

export const TripLocationInput = z.object({
  location: LocationInput,
});

/** The contact's answer to "is this your number?" on their invite page. */
export const PhoneCheckInput = z.object({ answer: z.enum(["ok", "wrong"]) });

/** A problem the app hit on someone's phone (scrubbed of personal data before sending). */
export const ClientErrorInput = z.object({
  kind: z.enum(["crash", "error", "promise"]),
  message: z.string().max(500),
  stack: z.string().max(3000).optional(),
  path: z.string().max(300),
  build: z.string().max(120).optional(),
});
export type ClientErrorInput = z.infer<typeof ClientErrorInput>;

/** She shares her location with the person who asked "where are you?". */
export const LocateShareInput = z.object({
  location: LocationInput.optional(),
});

/** End an alert that is running silently after the duress PIN. */
export const EndSilentInput = z.object({
  pin: z.string().max(12).optional(),
  password: z.string().max(128).optional(),
});

/** She opened her SMS app to text these contacts (alert_contacts ids or contact ids). */
export const SmsOpenedInput = z.object({
  contactIds: z.array(z.uuid()).min(1).max(20),
});

export const AckInput = z.object({
  type: z.enum(ACK_TYPES),
});

/** Web Push subscription as produced by PushManager.subscribe().toJSON() */
export const PushSubscriptionInput = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({
    p256dh: z.string().min(10).max(200),
    auth: z.string().min(10).max(100),
  }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

// ---------- Device (ESP32) API ----------

export const DEVICE_TRIGGERS = ["button", "motion", "test"] as const;

export const DeviceAlertInput = z.object({
  trigger: z.enum(DEVICE_TRIGGERS),
  location: LocationInput.optional(),
  battery: battery.optional(),
  /** device-side alert id, so a retried request does not create a second alert */
  clientRef: z.string().trim().min(1).max(40).optional(),
});

export const DeviceLocationBatchInput = z.object({
  locations: z.array(LocationInput).min(1).max(50),
  battery: battery.optional(),
});

export const DeviceHeartbeatInput = z.object({
  battery: battery.optional(),
  firmware: z.string().trim().max(40).optional(),
  rssi: z.number().int().min(-150).max(0).optional(),
});

export const DeviceSmsAckInput = z.object({
  /** phone number that replied OK to the device's SMS */
  fromPhone: bdPhone,
});

/** Feed: an anonymous story. It waits for an admin before anyone else sees it. */
export const FeedPostInput = z.object({
  category: z.enum(FEED_CATEGORIES),
  body: z.string().trim().min(FEED_BODY_MIN).max(FEED_BODY_MAX),
  area: z.string().trim().max(FEED_AREA_MAX).optional(),
  happened: z.enum(FEED_WHEN),
});

export const FeedCommentInput = z.object({
  body: z.string().trim().min(1).max(FEED_COMMENT_MAX),
});

export const FeedReactInput = z.object({
  kind: z.enum(FEED_REACTIONS),
  on: z.boolean(),
});

export const FeedReportInput = z.union([z.object({ postId: z.uuid() }), z.object({ commentId: z.string().regex(/^\d{1,18}$/) })]);

export const FeedRejectInput = z.object({
  reason: z.enum(FEED_REJECT_REASONS),
});

/** "I've arrived": tell these people; remember them for next time when asked. */
export const ArrivedInput = z.object({
  to: z.array(z.uuid()).min(1).max(10),
  remember: z.boolean().default(false),
});
