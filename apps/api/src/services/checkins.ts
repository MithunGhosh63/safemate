import type { CheckinSettings, CheckinSettingsInput, CheckinToday, LocationInput } from "@safemate/shared";
import { CHECKIN_ANSWER_MIN, CHECKIN_MAX_SNOOZES } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { tx, type Queryable } from "../db/pool.ts";
import { badRequest } from "../lib/http.ts";
import { startAlert } from "./alerts.ts";
import { enqueueJob } from "./jobs.ts";

/**
 * Daily check-in (off until she turns it on). At the time she picks, her phone asks
 * "Are you home safe?" with two buttons on the notification: "I'm home" and "30 min later".
 * One tap answers; the app doesn't even open. No answer in 30 minutes (a reminder 10 minutes
 * before): her people are alerted. "Not today" on the home screen skips one day.
 *
 * Never a false alarm from a phone that wasn't asked: when the question reaches none of her
 * phones (notifications off), nothing more happens that day.
 */

const ANSWER_MS = CHECKIN_ANSWER_MIN * 60_000;
const REMIND_BEFORE_MS = 10 * 60_000;
/** After a server restart she is still asked within this time of her check-in, never later. */
const LATE_LIMIT = "2 hours";

interface CheckinRow {
  id: string;
  user_id: string;
  day: string;
  asked_at: string | null;
  due_at: string | null;
  snoozes: number;
  answer: "home" | "skipped" | "unreached" | null;
  alert_id: string | null;
}

const bitsToDays = (bits: number) => [0, 1, 2, 3, 4, 5, 6].filter((d) => bits & (1 << d));
const daysToBits = (days: number[]) => days.reduce((b, d) => b | (1 << d), 0);
const iso = (t: string) => new Date(t).toISOString();

export function checkinSettings(u: { checkin_on: boolean; checkin_time: string; checkin_days: number }): CheckinSettings {
  return { on: u.checkin_on, time: String(u.checkin_time).slice(0, 5), days: bitsToDays(u.checkin_days) };
}

export async function saveCheckinSettings(ctx: Ctx, userId: string, input: CheckinSettingsInput): Promise<void> {
  if (input.on) {
    const r = await ctx.db.query<{ people: number; phones: number }>(
      `SELECT (SELECT count(*)::int FROM contacts WHERE user_id = $1) AS people,
              (SELECT count(*)::int FROM push_subscriptions WHERE user_id = $1) AS phones`,
      [userId],
    );
    // Someone to tell, and a phone to ask on.
    if (!r.rows[0]!.people) throw badRequest("checkin_needs_people");
    if (!r.rows[0]!.phones) throw badRequest("checkin_needs_notifications");
  }
  await ctx.db.query("UPDATE users SET checkin_on = $2, checkin_time = $3, checkin_days = $4 WHERE id = $1", [
    userId,
    input.on,
    input.time,
    daysToBits(input.days),
  ]);
  // Turning it off also calls off a question that is waiting for an answer.
  if (!input.on) await settleWaiting(ctx.db, userId, "skipped");
}

/** The question still open (asked, not answered, nobody alerted yet), whatever day it began. */
async function waitingRow(db: Queryable, userId: string, lock = false): Promise<CheckinRow | null> {
  const r = await db.query<CheckinRow>(
    `SELECT * FROM checkins WHERE user_id = $1 AND answer IS NULL AND alert_id IS NULL ORDER BY day DESC LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [userId],
  );
  return r.rows[0] ?? null;
}

async function settleWaiting(db: Queryable, userId: string, answer: "home" | "skipped"): Promise<boolean> {
  const r = await db.query(
    "UPDATE checkins SET answer = $2, answered_at = now() WHERE user_id = $1 AND answer IS NULL AND alert_id IS NULL",
    [userId, answer],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Today's check-in for the home screen; null when it is off. */
export async function getCheckinToday(ctx: Ctx, userId: string, now = new Date()): Promise<CheckinToday | null> {
  const u = (
    await ctx.db.query<{ on: boolean; day: string; at: string; today_on: boolean; late_end: string }>(
      `SELECT u.checkin_on AS on, d.day::text AS day,
         (d.day + u.checkin_time) AT TIME ZONE 'Asia/Dhaka' AS at,
         ((d.day + u.checkin_time) AT TIME ZONE 'Asia/Dhaka') + interval '${LATE_LIMIT}' AS late_end,
         (u.checkin_days & (1 << extract(dow FROM d.day)::int)) <> 0 AS today_on
       FROM users u CROSS JOIN LATERAL (SELECT ($2::timestamptz AT TIME ZONE 'Asia/Dhaka')::date AS day) d
       WHERE u.id = $1`,
      [userId, now.toISOString()],
    )
  ).rows[0];
  if (!u?.on) return null;
  const at = iso(u.at);
  const waiting = await waitingRow(ctx.db, userId);
  if (waiting) {
    return { state: "waiting", at, dueAt: iso(waiting.due_at!), canSnooze: waiting.snoozes < CHECKIN_MAX_SNOOZES };
  }
  const row = (await ctx.db.query<CheckinRow>("SELECT * FROM checkins WHERE user_id = $1 AND day = $2", [userId, u.day])).rows[0];
  const base = { at, dueAt: null, canSnooze: false };
  if (row) {
    const state = row.alert_id ? "alerted" : row.answer === "home" ? "done" : row.answer === "unreached" ? "unreached" : "skipped";
    return { ...base, state };
  }
  if (!u.today_on || now.getTime() >= Date.parse(u.late_end)) return { ...base, state: "none" };
  return { ...base, state: "upcoming" };
}

/**
 * Her answer from the app. home: "I'm home" · later: ask again in 30 minutes ·
 * skip: "not today" (also calls off a waiting question) · undo: take back today's "not today".
 */
export async function answerCheckin(
  ctx: Ctx,
  userId: string,
  answer: "home" | "later" | "skip" | "undo",
  now = new Date(),
): Promise<CheckinToday | null> {
  if (answer === "home") {
    await settleWaiting(ctx.db, userId, "home");
  } else if (answer === "later") {
    await snooze(ctx, userId, null);
  } else if (answer === "skip") {
    if (!(await settleWaiting(ctx.db, userId, "skipped"))) {
      await ctx.db.query(
        `INSERT INTO checkins(user_id, day, answer, answered_at)
         VALUES ($1, ($2::timestamptz AT TIME ZONE 'Asia/Dhaka')::date, 'skipped', now()) ON CONFLICT DO NOTHING`,
        [userId, now.toISOString()],
      );
    }
  } else {
    await ctx.db.query(
      `DELETE FROM checkins WHERE user_id = $1 AND day = ($2::timestamptz AT TIME ZONE 'Asia/Dhaka')::date
         AND asked_at IS NULL AND answer = 'skipped'`,
      [userId, now.toISOString()],
    );
  }
  return getCheckinToday(ctx, userId, now);
}

/** "30 min later": asked again in 30 minutes, with 30 more minutes to answer then. */
async function snooze(ctx: Ctx, userId: string, checkinId: string | null): Promise<void> {
  await tx(ctx.db, async (c) => {
    const w = await waitingRow(c, userId, true);
    if (!w || (checkinId && w.id !== checkinId)) return; // already answered: nothing to do
    if (w.snoozes >= CHECKIN_MAX_SNOOZES) throw badRequest("checkin_no_more_later");
    const askAt = new Date(Date.now() + ANSWER_MS);
    const due = new Date(askAt.getTime() + ANSWER_MS);
    await c.query("UPDATE checkins SET snoozes = snoozes + 1, due_at = $2 WHERE id = $1", [w.id, due.toISOString()]);
    await enqueueJob(c, "checkin", { checkinId: w.id, dueAt: due.toISOString(), step: "ask" }, askAt);
    await scheduleSteps(c, w.id, due);
  });
}

/** From a button on the notification (a signed link: works without opening the app or being logged in). */
export async function answerFromNotification(ctx: Ctx, token: string, answer: "home" | "later"): Promise<boolean> {
  const id = ctx.keys.verifyLink("checkin", token);
  if (!id) return false;
  const row = (await ctx.db.query<CheckinRow>("SELECT * FROM checkins WHERE id = $1", [id])).rows[0];
  if (!row) return false;
  if (row.answer || row.alert_id) return true; // already settled: nothing to change
  if (answer === "home") {
    await ctx.db.query(
      "UPDATE checkins SET answer = 'home', answered_at = now() WHERE id = $1 AND answer IS NULL AND alert_id IS NULL",
      [id],
    );
  } else {
    await snooze(ctx, row.user_id, id);
  }
  return true;
}

async function scheduleSteps(db: Queryable, checkinId: string, due: Date): Promise<void> {
  const dueAt = due.toISOString();
  await enqueueJob(db, "checkin", { checkinId, dueAt, step: "remind" }, new Date(due.getTime() - REMIND_BEFORE_MS));
  await enqueueJob(db, "checkin", { checkinId, dueAt, step: "alert" }, due);
}

/** Every minute: ask everyone whose time has come today. */
export async function askCheckins(ctx: Ctx, now = new Date()): Promise<number> {
  const r = await ctx.db.query<{ id: string; day: string }>(
    `SELECT u.id, d.day::text AS day
     FROM users u CROSS JOIN LATERAL (SELECT ($1::timestamptz AT TIME ZONE 'Asia/Dhaka')::date AS day) d
     WHERE u.checkin_on
       AND (u.checkin_days & (1 << extract(dow FROM d.day)::int)) <> 0
       AND $1::timestamptz >= (d.day + u.checkin_time) AT TIME ZONE 'Asia/Dhaka'
       AND $1::timestamptz < ((d.day + u.checkin_time) AT TIME ZONE 'Asia/Dhaka') + interval '${LATE_LIMIT}'
       AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.user_id = u.id AND (c.day = d.day OR (c.answer IS NULL AND c.alert_id IS NULL)))
       AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.user_id = u.id AND a.status <> 'resolved')
     LIMIT 500`,
    [now.toISOString()],
  );
  let asked = 0;
  for (const u of r.rows) {
    const due = new Date(now.getTime() + ANSWER_MS);
    const row = (
      await ctx.db.query<CheckinRow>(
        `INSERT INTO checkins(user_id, day, asked_at, due_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, day) DO NOTHING RETURNING *`,
        [u.id, u.day, now.toISOString(), due.toISOString()],
      )
    ).rows[0];
    if (!row) continue; // another server got there first
    if (!(await ask(ctx, row, "ask"))) {
      // None of her phones could be asked: no alert for a question she never saw.
      await ctx.db.query("UPDATE checkins SET answer = 'unreached', answered_at = now() WHERE id = $1", [row.id]);
      continue;
    }
    await scheduleSteps(ctx.db, row.id, due);
    asked++;
  }
  if (asked) ctx.log(`checkins: asked ${asked}`);
  return asked;
}

const dhakaTime = (t: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" }).format(new Date(t));

/** The question on her phone, with one-tap answers. Returns how many of her phones got it. */
async function ask(ctx: Ctx, row: CheckinRow, kind: "ask" | "remind"): Promise<number> {
  const lang = (await ctx.db.query<{ language: string }>("SELECT language FROM users WHERE id = $1", [row.user_id])).rows[0]?.language;
  const bn = lang === "bn";
  const time = dhakaTime(row.due_at!);
  const actions = [{ action: "home", title: bn ? "বাসায় আছি ✓" : "I'm home ✓" }];
  if (row.snoozes < CHECKIN_MAX_SNOOZES) actions.push({ action: "later", title: bn ? "৩০ মিনিট পরে" : "30 min later" });
  return ctx.push
    .toUser(row.user_id, {
      title: kind === "ask" ? (bn ? "আপনি কি নিরাপদে বাসায়?" : "Are you home safe?") : bn ? "এখনো উত্তর পাইনি" : "Still no answer",
      body:
        kind === "ask"
          ? bn
            ? `"বাসায় আছি" চাপুন। ${time}-এর মধ্যে উত্তর না দিলে আপনার প্রিয়জনদের জানানো হবে।`
            : `Tap "I'm home". If you don't answer by ${time}, your people are told.`
          : bn
            ? `১০ মিনিট পর আপনার প্রিয়জনদের জানানো হবে। ঠিক থাকলে "বাসায় আছি" চাপুন।`
            : `In 10 minutes your people are told. Tap "I'm home" if you're OK.`,
      url: "/?checkin=1",
      tag: `checkin-${row.id}`,
      requireInteraction: true,
      actions,
      answerUrl: `/api/checkin/${ctx.keys.signLink("checkin", row.id)}`,
      lang: bn ? "bn" : "en",
    })
    .catch(() => 0);
}

/** One step of a question (ask again after "later", the reminder, or the alert). Stale steps do nothing. */
export async function checkinStep(ctx: Ctx, checkinId: string, dueAt: string, step: string): Promise<void> {
  const open = (r: CheckinRow | undefined): r is CheckinRow =>
    !!r && !r.answer && !r.alert_id && !!r.due_at && iso(r.due_at) === dueAt;
  if (step !== "alert") {
    const row = (await ctx.db.query<CheckinRow>("SELECT * FROM checkins WHERE id = $1", [checkinId])).rows[0];
    if (open(row)) await ask(ctx, row, step === "remind" ? "remind" : "ask");
    return;
  }
  await tx(ctx.db, async (c) => {
    const row = (await c.query<CheckinRow>("SELECT * FROM checkins WHERE id = $1 FOR UPDATE", [checkinId])).rows[0];
    if (!open(row)) return;
    const r = await startAlert(ctx, {
      userId: row.user_id,
      source: "daily_checkin",
      location: await openTripLocation(c, row.user_id),
    });
    await c.query("UPDATE checkins SET alert_id = $2 WHERE id = $1", [row.id, r.alert.id]);
  });
}

/** Where she was last seen, if she is on a safe trip right now. */
async function openTripLocation(db: Queryable, userId: string): Promise<LocationInput | undefined> {
  const t = (
    await db.query<{ last_lat: number | null; last_lng: number | null; last_accuracy: number | null; last_located_at: string | null }>(
      "SELECT last_lat, last_lng, last_accuracy, last_located_at FROM trips WHERE user_id = $1 AND ended_at IS NULL",
      [userId],
    )
  ).rows[0];
  if (!t || t.last_lat === null || t.last_lng === null || !t.last_located_at) return undefined;
  return { lat: t.last_lat, lng: t.last_lng, accuracy: t.last_accuracy ?? undefined, recordedAt: iso(t.last_located_at) };
}

/** The time of the question she didn't answer (shown to her people). */
export async function missedCheckinAt(db: Queryable, alertId: string): Promise<string | null> {
  const r = await db.query<{ asked_at: string }>("SELECT asked_at FROM checkins WHERE alert_id = $1 ORDER BY day LIMIT 1", [alertId]);
  return r.rows[0] ? iso(r.rows[0].asked_at) : null;
}
