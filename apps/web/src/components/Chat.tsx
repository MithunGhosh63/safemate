import type { ChatView } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { get, post } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { MessageIcon } from "./Icons";
import { Notice } from "./ui";

/**
 * A small group thread while an alert or a safe trip is on: her and her people.
 * Quick replies are one tap (typing is hard in a bad moment); a short note can be typed too.
 * `url` is the thread's API path ("/alerts/:id/messages", "/watch/:token/messages", …).
 */
export function Chat({ url, quick, title }: { url: string; quick: string[]; title?: string }) {
  const { s, locale, errorText } = useI18n();
  const qc = useQueryClient();
  const key = ["messages", url];
  const q = useQuery({
    queryKey: key,
    queryFn: () => get<ChatView>(url),
    // Live updates also come through the event stream; this is the fallback.
    refetchInterval: (qq) => (qq.state.data && !qq.state.data.open ? false : 8_000),
  });
  const [text, setText] = useState("");
  const send = useMutation({
    mutationFn: (body: string) => post(url, { body }),
    onSuccess: () => {
      setText("");
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const list = useRef<HTMLOListElement>(null);
  const count = q.data?.messages.length ?? 0;
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [count]);

  const view = q.data;
  if (!view || (!view.open && view.messages.length === 0)) return null;
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(iso));

  return (
    <section className="surface mt-4 px-4 py-4" aria-labelledby="chat-h">
      <h2 id="chat-h" className="flex items-center gap-2 text-[17px] font-semibold">
        <MessageIcon size={18} />
        {title ?? s.chat.title}
      </h2>

      {view.messages.length ? (
        <ol ref={list} className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1" aria-live="polite">
          {view.messages.map((m) => (
            <li key={m.id} className={`flex flex-col ${m.mine ? "items-end" : "items-start"}`}>
              {m.mine ? null : <span className="mb-0.5 px-1 text-[12.5px] font-semibold text-muted">{m.name}</span>}
              <span
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[15.5px] leading-snug ${
                  m.mine
                    ? "rounded-br-md bg-brand text-white"
                    : m.her
                      ? "rounded-bl-md bg-brand-wash text-ink"
                      : "rounded-bl-md bg-card-2 text-ink"
                }`}
              >
                {m.body}
              </span>
              <span className="mt-0.5 px-1 text-[12px] text-faint">{time(m.at)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-[14.5px] text-muted">{s.chat.empty}</p>
      )}

      {view.open ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {quick.map((qr) => (
              <button
                key={qr}
                type="button"
                disabled={send.isPending}
                onClick={() => send.mutate(qr)}
                className="h-10 rounded-full bg-brand-wash px-3.5 text-[14.5px] font-semibold text-brand hover:bg-[#dfd2ff] disabled:opacity-60"
              >
                {qr}
              </button>
            ))}
          </div>
          <form
            className="mt-3 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) send.mutate(text.trim());
            }}
          >
            <label className="sr-only" htmlFor={`chat-${url}`}>
              {s.chat.label}
            </label>
            <input
              id={`chat-${url}`}
              value={text}
              maxLength={300}
              autoComplete="off"
              onChange={(e) => setText(e.target.value)}
              className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-card px-3.5 text-[16px] text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
            />
            <button
              type="submit"
              disabled={!text.trim() || send.isPending}
              className="h-12 shrink-0 rounded-xl bg-brand px-4 text-[15px] font-semibold text-white disabled:bg-brand/40"
            >
              {s.chat.send}
            </button>
          </form>
          {send.error ? (
            <div className="mt-3">
              <Notice tone="error">{errorText(send.error)}</Notice>
            </div>
          ) : null}
        </>
      ) : (
        <p className="mt-3 text-[14px] text-muted">{s.chat.closed}</p>
      )}
    </section>
  );
}
