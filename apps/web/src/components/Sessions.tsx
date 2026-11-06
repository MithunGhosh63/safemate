import type { SignedInSession } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { del, get, post } from "../lib/api";
import { useNow } from "../lib/hooks";
import { useDateTime, useI18n, useRelativeTime } from "../lib/i18n";
import { Button, Notice } from "./ui";

export const sessionsKey = ["sessions"] as const;

/** Settings: every browser where she is signed in, with "sign out" for the others. */
export function SessionsSection() {
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const now = useNow(60_000);
  const rel = useRelativeTime();
  const dateTime = useDateTime();
  const loc = useLocation();
  const ref = useRef<HTMLElement>(null);
  const q = useQuery({
    queryKey: sessionsKey,
    queryFn: async () => (await get<{ sessions: SignedInSession[] }>("/me/sessions")).sessions,
  });
  const done = (d: { sessions: SignedInSession[] }) => qc.setQueryData(sessionsKey, d.sessions);
  const endOne = useMutation({
    mutationFn: (id: string) => del<{ sessions: SignedInSession[] }>(`/me/sessions/${id}`),
    onSuccess: done,
  });
  const endOthers = useMutation({
    mutationFn: () => post<{ sessions: SignedInSession[] }>("/me/sessions/end-others"),
    onSuccess: done,
  });

  // Opened from the "new sign-in" notification: show this section.
  const list = q.data;
  useEffect(() => {
    if (list && loc.hash === "#sessions") ref.current?.scrollIntoView({ block: "start" });
  }, [list, loc.hash]);

  const name = (x: SignedInSession) =>
    x.browser && x.os ? f(s.sessions.device, { browser: x.browser, os: x.os }) : (x.browser ?? x.os ?? s.sessions.unknown);
  const others = list?.filter((x) => !x.current).length ?? 0;

  return (
    <section ref={ref} id="sessions" className="surface mb-4 scroll-mt-4 px-5 py-5" aria-labelledby="sessions-h">
      <h2 id="sessions-h" className="mb-1 text-[18px] font-semibold">
        {s.sessions.title}
      </h2>
      <p className="mb-3 text-[15px] text-ink-2">{s.sessions.intro}</p>
      {q.error ? <Notice tone="error">{i.errorText(q.error)}</Notice> : null}
      <ul className="flex flex-col">
        {list?.map((x) => (
          <li key={x.id} className="flex items-center gap-3 border-t border-line py-3 first:border-t-0">
            <div className="min-w-0 flex-1">
              <p className="text-[16px] font-semibold">
                {name(x)}
                {x.current ? (
                  <span className="ml-2 rounded-full bg-leaf-wash px-2 py-0.5 text-[13px] font-semibold text-leaf-ink">
                    {s.sessions.thisOne}
                  </span>
                ) : null}
              </p>
              <p className="text-[14px] text-muted">
                {x.current
                  ? f(s.sessions.since, { time: dateTime(x.signedInAt) })
                  : f(s.sessions.lastActive, { time: rel(x.lastActiveAt, now) })}
              </p>
            </div>
            {x.current ? null : (
              <Button
                tone="quiet"
                onClick={() => endOne.mutate(x.id)}
                busy={endOne.isPending && endOne.variables === x.id}
                aria-label={f(s.sessions.signOutOne, { name: name(x) })}
              >
                {s.sessions.signOut}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others > 1 ? (
        <div className="mt-2">
          <Button tone="outline" block onClick={() => endOthers.mutate()} busy={endOthers.isPending}>
            {s.sessions.signOutAll}
          </Button>
        </div>
      ) : null}
      {endOne.isSuccess || endOthers.isSuccess ? (
        <div className="mt-3">
          <Notice tone="ok">{s.sessions.signedOut}</Notice>
        </div>
      ) : null}
    </section>
  );
}
