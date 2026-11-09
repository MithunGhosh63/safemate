import type { ArrivedResult, Contact } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { post } from "../lib/api";
import { useI18n, useNameList } from "../lib/i18n";
import { keys } from "../lib/queries";
import { smsHref } from "../lib/sms";
import { CheckIcon } from "./Icons";
import { Button, Notice, Sheet } from "./ui";

const WAIT = 3;

/**
 * "I've arrived safely" (D57): one tap tells the people she chose. The first time she picks them
 * (her first-round people are ticked); after that a tap starts 3 seconds she can undo, then sends.
 */
export function ArrivedButton({ people, saved, firstRound }: { people: Contact[]; saved: string[]; firstRound: number }) {
  const { s, f, errorText } = useI18n();
  const names = useNameList();
  const qc = useQueryClient();
  const chosen = saved.filter((id) => people.some((p) => p.id === id));
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [left, setLeft] = useState<number | null>(null);
  const [result, setResult] = useState<ArrivedResult | null>(null);

  const send = useMutation({
    mutationFn: (v: { to: string[]; remember: boolean }) => post<ArrivedResult>("/me/arrived", v),
    onSuccess: (r, v) => {
      setResult(r);
      setPicking(false);
      if (v.remember) void qc.invalidateQueries({ queryKey: keys.me });
    },
  });

  // The 3 seconds to undo a tap made by mistake.
  useEffect(() => {
    if (left === null) return;
    if (left <= 0) {
      setLeft(null);
      send.mutate({ to: chosen, remember: false });
      return;
    }
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps

  const openPicker = () => {
    setPick(chosen.length ? chosen : people.slice(0, Math.max(firstRound, 1)).map((p) => p.id));
    send.reset();
    setPicking(true);
  };
  const tap = () => {
    setResult(null);
    send.reset();
    if (chosen.length) setLeft(WAIT);
    else openPicker();
  };
  const chosenNames = names(people.filter((p) => chosen.includes(p.id)).map((p) => p.name));

  return (
    <div className="mt-3">
      {left !== null ? (
        <div className="surface flex items-center justify-between gap-3 px-4 py-3" role="status">
          <span className="text-[16px] font-semibold text-leaf-ink">{f(s.arrived.sending, { n: left })}</span>
          <Button size="sm" tone="outline" onClick={() => setLeft(null)}>
            {s.arrived.undo}
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={tap}
          disabled={send.isPending}
          className="surface flex w-full items-center gap-3 px-4 py-3 text-left"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-leaf-wash text-leaf-ink" aria-hidden="true">
            <CheckIcon size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{s.arrived.button}</span>
            <span className="block truncate text-[14px] text-muted">
              {chosen.length ? f(s.arrived.sub, { names: chosenNames }) : s.arrived.subNone}
            </span>
          </span>
        </button>
      )}

      {result ? (
        <div className="mt-2 flex flex-col gap-2">
          {result.told.length ? <Notice tone="ok">{f(s.arrived.told, { names: names(result.told) })}</Notice> : null}
          {result.sms.length ? (
            <>
              <p className="text-[14.5px] text-ink-2">{f(s.arrived.smsThem, { names: names(result.sms.map((x) => x.name)) })}</p>
              <div className="flex flex-wrap gap-2">
                {result.sms.map((x) => (
                  <a
                    key={x.phone}
                    href={smsHref([x.phone], s.arrived.smsText)}
                    className="flex h-10 items-center rounded-full border border-line bg-card px-4 text-[15px] font-semibold text-ink"
                  >
                    {f(s.arrived.sms, { name: x.name })}
                  </a>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {send.error && !picking ? (
        <div className="mt-2">
          <Notice tone="error">{errorText(send.error)}</Notice>
        </div>
      ) : null}
      {chosen.length ? (
        <button type="button" onClick={openPicker} className="mt-2 text-[14px] text-muted underline underline-offset-4">
          {s.arrived.change}
        </button>
      ) : null}

      <Sheet open={picking} onClose={() => setPicking(false)} title={s.arrived.pickTitle}>
        <p className="text-[15px] text-ink-2">{s.arrived.pickBody}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {people.map((p) => {
            const on = pick.includes(p.id);
            return (
              <label
                key={p.id}
                className={`flex h-10 cursor-pointer items-center rounded-full border px-4 text-[15px] font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-turmeric-bright ${
                  on ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => setPick(on ? pick.filter((x) => x !== p.id) : [...pick, p.id])}
                />
                {p.name}
              </label>
            );
          })}
        </div>
        {send.error ? (
          <div className="mt-3">
            <Notice tone="error">{errorText(send.error)}</Notice>
          </div>
        ) : null}
        <Button
          size="lg"
          tone="leaf"
          block
          className="mt-4"
          disabled={!pick.length}
          busy={send.isPending}
          onClick={() => send.mutate({ to: pick, remember: true })}
        >
          {s.arrived.send}
        </Button>
      </Sheet>
    </div>
  );
}
