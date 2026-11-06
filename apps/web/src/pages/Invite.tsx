import { LOCATE_SHARE_MIN } from "@safemate/shared/constants";
import type { InviteView, LocateView } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { PinIcon } from "../components/Icons";
import { MapView } from "../components/MapView";
import { Button, LanguageSwitch, Notice, Spinner } from "../components/ui";
import { get, post } from "../lib/api";
import { mapsLink } from "../lib/geo";
import { useNow } from "../lib/hooks";
import { useI18n, useRelativeTime } from "../lib/i18n";
import { currentPushEndpoint, pushSupport, subscribeToPush } from "../lib/push";

/** A trusted contact opens this once to agree and turn on alerts in their browser. */
export function Invite() {
  const { token = "" } = useParams();
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const key = ["invite", token];
  const [problem, setProblem] = useState<"blocked" | "unsupported" | "notConfigured" | null>(
    pushSupport() === "unsupported" ? "unsupported" : null,
  );

  const q = useQuery({
    queryKey: key,
    queryFn: () => get<{ invite: InviteView; pushPublicKey: string | null }>(`/invite/${token}`),
  });

  const enable = useMutation({
    mutationFn: async () => {
      const key = q.data?.pushPublicKey;
      if (!key) {
        setProblem("notConfigured");
        await post(`/invite/${token}/accept`);
        return null;
      }
      const sub = await subscribeToPush(key);
      if (!sub) {
        setProblem("blocked");
        return null;
      }
      setProblem(null);
      return post<{ invite: InviteView }>(`/invite/${token}/push`, sub);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });

  const disable = useMutation({
    mutationFn: async () => post(`/invite/${token}/push/remove`, { endpoint: await currentPushEndpoint() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });

  return (
    <div className="safe-top mx-auto flex min-h-dvh max-w-[30rem] flex-col px-6 pb-10 pt-6">
      <div className="mb-10 flex justify-end">
        <LanguageSwitch />
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : q.error || !q.data ? (
        <Notice tone="error">{i.errorText(q.error)}</Notice>
      ) : (
        <>
          <div className="mb-8 flex items-center" aria-hidden="true">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-thread text-lg font-bold text-white">
              {[...q.data.invite.ownerName][0]}
            </span>
            <span className="stitch-x flex-1 text-thread" />
            <span className="grid h-14 w-14 place-items-center rounded-full bg-brand text-lg font-bold text-white">
              {[...q.data.invite.contactName][0]}
            </span>
          </div>
          <h1 className="text-[28px] font-bold leading-tight">{f(s.invite.title, { owner: q.data.invite.ownerName })}</h1>
          <p className="mt-3 text-[17px] text-ink-2">{f(s.invite.body, { owner: q.data.invite.ownerName })}</p>

          <div className="mt-8 flex flex-col gap-3">
            {q.data.invite.pushEnabled ? (
              <>
                <Notice tone="ok">
                  <strong className="block">{s.invite.onTitle}</strong>
                  {s.invite.onBody}
                </Notice>
                <Button tone="quiet" onClick={() => disable.mutate()} busy={disable.isPending}>
                  {s.invite.turnOff}
                </Button>
              </>
            ) : (
              <Button size="lg" block onClick={() => enable.mutate()} busy={enable.isPending} disabled={problem === "unsupported"}>
                {s.invite.turnOn}
              </Button>
            )}
            {problem ? <Notice tone="warn">{s.invite[problem]}</Notice> : null}
            {enable.error ? <Notice tone="error">{i.errorText(enable.error)}</Notice> : null}
          </div>
          <PhoneCheck token={token} invite={q.data.invite} />
          <WhereIs token={token} owner={q.data.invite.ownerName} />
        </>
      )}
    </div>
  );
}

/** "Where is she?": ask her to share her location for a few minutes; see it here while she does. */
function WhereIs({ token, owner }: { token: string; owner: string }) {
  const i = useI18n();
  const { s, f, locale } = i;
  const qc = useQueryClient();
  const now = useNow(15_000);
  const rel = useRelativeTime();
  const first = owner.split(" ")[0] ?? owner;
  const key = ["invite", token, "locate"];
  const q = useQuery({
    queryKey: key,
    queryFn: async () => (await get<{ locate: LocateView }>(`/invite/${token}/locate`)).locate,
    // While waiting for her, or while she shares: check often.
    refetchInterval: (x) => (x.state.data?.askedAt ? 10_000 : false),
  });
  const ask = useMutation({
    mutationFn: async () => (await post<{ locate: LocateView }>(`/invite/${token}/locate`)).locate,
    onSuccess: (d) => qc.setQueryData(key, d),
  });
  const v = q.data;
  if (!v) return null;
  const time = (t: string) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(t));
  const loc = v.location;

  return (
    <section className="mt-10 border-t border-line pt-8" aria-labelledby="where-h">
      <h2 id="where-h" className="text-[22px] font-bold">
        {v.sharedUntil ? f(s.locate.sharedTitle, { name: first }) : f(s.locate.title, { name: first })}
      </h2>
      {v.sharedUntil ? (
        <>
          <p className="mt-1 text-[15px] text-ink-2">{f(s.locate.sharedUntil, { time: time(v.sharedUntil) })}</p>
          {loc ? (
            <div className="mt-4">
              <MapView points={[loc]} height={260} label={f(s.locate.mapLabel, { name: first })} />
              <div className="mt-2 flex items-center justify-between gap-3 text-[15px]">
                <span className="text-muted">{f(s.watch.updated, { time: rel(loc.recordedAt, now) })}</span>
                <a
                  href={mapsLink(loc.lat, loc.lng)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex items-center gap-1 font-semibold text-ink underline underline-offset-4"
                >
                  <PinIcon size={17} />
                  {s.watch.openMaps}
                </a>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-[15px] text-muted">{s.locate.waiting}</p>
          )}
        </>
      ) : v.askedAt ? (
        <div className="mt-3 flex flex-col gap-2">
          <Notice>{f(s.locate.asked, { time: time(v.askedAt) })}</Notice>
          {v.nextAskAt ? <p className="text-[14px] text-muted">{f(s.locate.askAgain, { time: time(v.nextAskAt) })}</p> : null}
        </div>
      ) : (
        <>
          <p className="mt-1 text-[16px] text-ink-2">{f(s.locate.body, { min: LOCATE_SHARE_MIN })}</p>
          <div className="mt-4">
            <Button block tone="quiet" onClick={() => ask.mutate()} busy={ask.isPending}>
              <PinIcon size={18} />
              {s.locate.ask}
            </Button>
          </div>
        </>
      )}
      {ask.error ? (
        <div className="mt-3">
          <Notice tone="error">{i.errorText(ask.error)}</Notice>
        </div>
      ) : null}
    </section>
  );
}

/** "Is this your number?" A wrong one is told to her at once, so she can fix it before it matters. */
function PhoneCheck({ token, invite }: { token: string; invite: InviteView }) {
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const [again, setAgain] = useState(false);
  const first = invite.ownerName.split(" ")[0] ?? invite.ownerName;
  const answer = useMutation({
    mutationFn: (a: "ok" | "wrong") => post<{ invite: InviteView }>(`/invite/${token}/phone`, { answer: a }),
    onSuccess: (d) => {
      setAgain(false);
      qc.setQueryData(["invite", token], (old: { invite: InviteView } | undefined) => (old ? { ...old, invite: d.invite } : old));
    },
  });
  const done = invite.phoneCheck && !again;
  return (
    <section className="mt-10 border-t border-line pt-8" aria-labelledby="phone-h">
      <h2 id="phone-h" className="text-[22px] font-bold">
        {s.invite.phoneTitle}
      </h2>
      <p className="mt-2 font-mono text-[22px] font-semibold tracking-wide">{invite.phoneHint}</p>
      {done ? (
        <p className={`mt-2 text-[15px] ${invite.phoneCheck === "ok" ? "text-leaf-ink" : "text-thread-deep"}`}>
          {invite.phoneCheck === "ok" ? s.invite.phoneOk : f(s.invite.phoneWrongDone, { name: first })}{" "}
          <button type="button" className="font-medium text-ink-2 underline underline-offset-4" onClick={() => setAgain(true)}>
            {s.invite.phoneChange}
          </button>
        </p>
      ) : (
        <>
          <p className="mt-1 text-[15px] text-ink-2">{f(s.invite.phoneBody, { name: first })}</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button tone="outline" onClick={() => answer.mutate("ok")} busy={answer.isPending && answer.variables === "ok"}>
              {s.invite.phoneYes}
            </Button>
            <Button tone="quiet" onClick={() => answer.mutate("wrong")} busy={answer.isPending && answer.variables === "wrong"}>
              {s.invite.phoneNo}
            </Button>
          </div>
        </>
      )}
      {answer.error ? (
        <div className="mt-3">
          <Notice tone="error">{i.errorText(answer.error)}</Notice>
        </div>
      ) : null}
    </section>
  );
}
