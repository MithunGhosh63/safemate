import { z } from "zod";
import path from "node:path";

const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().default("postgres://safemate:safemate_dev@127.0.0.1:5432/safemate"),
  APP_SECRET: z.string().min(32, "APP_SECRET must be at least 32 characters").optional(),
  /** the previous APP_SECRET while changing keys: data is moved to the new one at start-up */
  APP_SECRET_OLD: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(32, "APP_SECRET_OLD must be at least 32 characters").optional(),
  ),
  PUBLIC_URL: z.string().url().default("http://localhost:5173"),
  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
  VAPID_SUBJECT: z.string().default("mailto:safemate@example.com"),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  WEB_DIST: z.string().optional(),
  /** Map tiles. OpenStreetMap's own servers are for light use only: set a provider for production. */
  MAP_TILE_URL: z.string().default("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"),
  MAP_TILE_ATTRIBUTION: z.string().default("© OpenStreetMap"),
  /** Nearby police stations and hospitals on the contact's alert page (OpenStreetMap data). Empty: off. */
  OVERPASS_URL: z.string().default("https://overpass-api.de/api/interpreter"),
  /** Daily database backups made by the server (laptop setups). Relative to apps/api; "" turns them off (Docker has its own). */
  BACKUP_DIR: z.string().default("../../backups"),
  BACKUP_KEEP_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  /** folder with pg_dump / pg_restore, if they are not on the PATH */
  PG_BIN: z.string().optional(),
  /** Accounts that see the admin page (counts only), comma-separated mobile numbers. */
  ADMIN_PHONES: z.string().optional().default(""),
  /** Shown on the privacy and terms pages as the address for questions and data requests. */
  SUPPORT_EMAIL: z.string().optional().default(""),
  /** SMS gateway: none | log (prints to the server log) | smsnetbd (sms.net.bd / Alpha SMS) | bulksmsbd */
  SMS_PROVIDER: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["none", "log", "smsnetbd", "bulksmsbd"]).optional()),
  SMS_API_KEY: z.string().optional().default(""),
  SMS_SENDER_ID: z.string().optional().default(""),
  /** most SMS the server sends per day (protects the balance from abuse) */
  SMS_DAILY_LIMIT: z.coerce.number().int().min(0).default(300),
  /** server SMS to contacts without notifications during app alerts */
  SMS_ALERTS: z
    .string()
    .optional()
    .transform((v) => v !== "false" && v !== "0"),
});

export interface Config {
  env: "development" | "production" | "test";
  isProd: boolean;
  port: number;
  host: string;
  databaseUrl: string;
  appSecret: string;
  appSecretOld: string | null;
  publicUrl: string;
  vapid: { publicKey: string; privateKey: string; subject: string } | null;
  trustProxy: boolean;
  webDist: string | undefined;
  map: { tileUrl: string; attribution: string; imgSrc: string };
  /** Overpass API endpoint for nearby police / hospitals; "" turns the feature off */
  overpassUrl: string;
  supportEmail: string;
  adminPhones: string[];
  /** daily backups by the server; dir "" = off */
  backup: { dir: string; keepDays: number; pgBin?: string };
  sms: { provider: "none" | "log" | "smsnetbd" | "bulksmsbd"; apiKey: string; senderId: string; dailyLimit: number; alerts: boolean };
  /** worker poll interval for jobs (ms) */
  jobPollMs: number;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const e = Env.parse(process.env);
  const isProd = e.NODE_ENV === "production";
  let appSecret = e.APP_SECRET;
  if (!appSecret) {
    if (isProd) throw new Error("APP_SECRET is required in production");
    // Development only: stable but obviously-not-secret default so links survive restarts.
    appSecret = "dev-only-secret-do-not-use-in-production-0000";
  }
  const vapid =
    e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY
      ? { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY, subject: e.VAPID_SUBJECT }
      : null;
  return {
    env: e.NODE_ENV,
    isProd,
    port: e.PORT,
    host: e.HOST,
    databaseUrl: e.DATABASE_URL,
    appSecret,
    appSecretOld: e.APP_SECRET_OLD ?? null,
    publicUrl: e.PUBLIC_URL.replace(/\/$/, ""),
    vapid,
    trustProxy: e.TRUST_PROXY,
    webDist: e.WEB_DIST,
    map: { tileUrl: e.MAP_TILE_URL, attribution: e.MAP_TILE_ATTRIBUTION, imgSrc: tileImgSrc(e.MAP_TILE_URL) },
    overpassUrl: e.OVERPASS_URL,
    supportEmail: e.SUPPORT_EMAIL.trim(),
    adminPhones: e.ADMIN_PHONES.split(",")
      .map((p) => p.trim())
      .filter(Boolean),
    backup: {
      dir: e.NODE_ENV === "test" || !e.BACKUP_DIR.trim() ? "" : path.resolve(e.BACKUP_DIR.trim()),
      keepDays: e.BACKUP_KEEP_DAYS,
      pgBin: e.PG_BIN?.trim() || undefined,
    },
    sms: {
      // Development and tests print SMS to the log; production sends nothing until a gateway is set.
      provider: e.SMS_PROVIDER ?? (isProd ? "none" : "log"),
      apiKey: e.SMS_API_KEY,
      senderId: e.SMS_SENDER_ID,
      dailyLimit: e.SMS_DAILY_LIMIT,
      alerts: e.SMS_ALERTS,
    },
    jobPollMs: 1000,
    ...overrides,
  };
}

/** CSP img-src entry for a tile URL template: "https://{s}.tile.example.org/..." -> "https://*.tile.example.org". */
export function tileImgSrc(template: string): string {
  const m = /^(https?):\/\/([^/]+)/.exec(template);
  if (!m) throw new Error("MAP_TILE_URL must start with http:// or https://");
  const host = m[2]!.replace(/\{[a-z]\}/g, "*");
  // A placeholder in the middle of a label is not a valid CSP wildcard: allow the parent domain instead.
  const safe = /^\*\./.test(host) || !host.includes("*") ? host : `*.${host.split(".").slice(1).join(".")}`;
  return `${m[1]}://${safe}`;
}
