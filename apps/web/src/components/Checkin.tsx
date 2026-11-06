import type { CheckinToday, Me } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { post, put } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { keys, useCheckinToday, useMe } from "../lib/queries";
import { Button, Notice } from "./ui";

/** Saturday first, as the week runs in Bangladesh. */
const WEEK = [6, 0, 1, 2, 3, 4, 5];

function useAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (answer: "home" | "later" | "skip" | "undo") =>
      (await post<{ today: CheckinToday | null }>("/checkins/today", { answer })).today,
    onSuccess: (today) => qc.setQueryData(keys.checkin, today),
  });
}

/**
 * Home screen. `top`: the question waiting for her answer (it goes first).
 * Otherwise one quiet line: today's time with "Not today", or that today is skipped.
 */
export function CheckinCard({ top = false }: { top?: boolean }) {
  const { s, f, locale, errorText } = useI18n();
  const me = useMe().data;
  const q = useCheckinToday(!!me?.checkin.on);
  const answer = useAnswer();
  const today = q.data;
  if (!me?.checkin.on || !today) return null;
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(iso));

  if (top) {
    if (today.state !== "waiting") return null;
    return (
      <section aria-live="polite" className="mb-3 rounded-[22px] border-2 border-brand bg-card px-5 py-5">
        <h2 className="text-[22px] font-bold leading-tight">{s.checkin.waitingTitle}</h2>
        <p className="mt-1 text-[15.5px] text-ink-2">{f(s.checkin.waitingBody, { time: time(today.dueAt!) })}</p>
        <div className="mt-4 flex flex-col gap-2">
          <Button
            tone="leaf"
            size="lg"
            block
            busy={answer.isPending && answer.variables === "home"}
            onClick={() => answer.mutate("home")}
          >
            {s.checkin.home}
          </Button>
          {today.canSnooze ? (
            <Button
              tone="outline"
              block
              busy={answer.isPending && answer.variables === "later"}
              onClick={() => answer.mutate("later")}
            >
              {s.checkin.later}
            </Button>
          ) : null}
        </div>
        {answer.error ? (
          <div className="mt-3">
            <Notice tone="error">{errorText(answer.error)}</Notice>
          </div>
        ) : null}
      </section>
    );
  }

  if (today.state === "unreached") {
    return (
      <div className="mt-3">
        <Notice tone="warn">{s.checkin.unreached}</Notice>
      </div>
    );
  }
  if (today.state !== "upcoming" && today.state !== "skipped") return null;
  return (
    <div className="mt-3 flex min-h-12 items-center justify-between gap-3 rounded-[var(--radius-soft)] border border-line bg-card px-4 py-2 text-[15px]">
      <span className="text-ink-2">
        {today.state === "upcoming" ? f(s.checkin.upcoming, { time: time(today.at) }) : s.checkin.skipped}
      </span>
      <button
        type="button"
        disabled={answer.isPending}
        onClick={() => answer.mutate(today.state === "upcoming" ? "skip" : "undo")}
        className="h-10 shrink-0 font-semibold text-ink underline underline-offset-4"
      >
        {today.state === "upcoming" ? s.checkin.notToday : s.checkin.undo}
      </button>
    </div>
  );
}

/** Settings: off until she turns it on; then her time and days. */
export function CheckinSettings({
  me,
  Section,
}: {
  me: Me;
  Section: (p: { title: string; children: React.ReactNode }) => React.ReactNode;
}) {
  const { s, errorText } = useI18n();
  const qc = useQueryClient();
  const [time, setTime] = useState(me.checkin.time);
  const [days, setDays] = useState(me.checkin.days);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: async (body: Me["checkin"]) => (await put<{ today: CheckinToday | null }>("/me/checkin", body)).today,
    onSuccess: (today, body) => {
      qc.setQueryData<Me>(keys.me, (m) => (m ? { ...m, checkin: body } : m));
      qc.setQueryData(keys.checkin, today);
      setSaved(body.on && me.checkin.on);
    },
  });
  const on = me.checkin.on;
  const changed = time !== me.checkin.time || days.join() !== me.checkin.days.join();
  const toggleDay = (d: number) => {
    setSaved(false);
    setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort());
  };

  return (
    <Section title={s.checkin.title}>
      <p className="text-[15px] text-ink-2">{s.checkin.body}</p>
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-[15px] font-medium">
          {on ? <span className="font-semibold text-leaf-ink">{s.settings.on}</span> : s.checkin.offNote}
        </p>
        <Button
          size="sm"
          tone="outline"
          busy={save.isPending && save.variables?.on !== on}
          disabled={!on && !me.pushEnabled}
          onClick={() => {
            setSaved(false);
            save.mutate({ on: !on, time, days: days.length ? days : me.checkin.days });
          }}
        >
          {on ? s.settings.turnOff : s.settings.turnOn}
        </Button>
      </div>
      {!on && !me.pushEnabled ? (
        <div className="mt-3">
          <Notice tone="info">{s.checkin.needsPush}</Notice>
        </div>
      ) : null}

      {on ? (
        <form
          className="mt-4 flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (days.length) save.mutate({ on: true, time, days });
          }}
        >
          <label className="flex items-center justify-between gap-3 text-[15px] font-medium text-ink-2">
            {s.checkin.time}
            <input
              type="time"
              required
              value={time}
              onChange={(e) => {
                setSaved(false);
                setTime(e.target.value);
              }}
              className="h-12 rounded-[var(--radius-soft)] border border-line bg-card px-3 text-[17px] font-semibold text-ink"
            />
          </label>
          <fieldset>
            <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.checkin.days}</legend>
            <div className="flex flex-wrap gap-2">
              {WEEK.map((d) => {
                const picked = days.includes(d);
                return (
                  <label
                    key={d}
                    className={`flex h-10 min-w-12 cursor-pointer items-center justify-center rounded-full border px-3 text-[15px] font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-turmeric-bright ${
                      picked ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                    }`}
                  >
                    <input type="checkbox" className="sr-only" checked={picked} onChange={() => toggleDay(d)} />
                    {s.checkin.dayNames[d]}
                  </label>
                );
              })}
            </div>
          </fieldset>
          {changed ? (
            <Button type="submit" tone="outline" busy={save.isPending} disabled={!days.length}>
              {s.checkin.save}
            </Button>
          ) : null}
          {saved && !changed ? <Notice tone="ok">{s.checkin.saved}</Notice> : null}
          <p className="text-[13.5px] text-muted">{s.checkin.tellPeople}</p>
        </form>
      ) : null}
      {save.error ? (
        <div className="mt-3">
          <Notice tone="error">{errorText(save.error)}</Notice>
        </div>
      ) : null}
    </Section>
  );
}
