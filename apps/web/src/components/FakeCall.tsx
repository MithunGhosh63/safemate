import { useEffect, useState } from "react";
import { answerFakeCall, endFakeCall, savedCallerName, startFakeCall, useFakeCall } from "../lib/fakeCall";
import { useNow } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { PhoneIcon } from "./Icons";
import { Button, Field, Sheet } from "./ui";

const DELAYS = [0, 10, 30, 60];

const MUTE = (
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16" />
  </>
);
const KEYPAD = (
  <>
    {[5, 12, 19].flatMap((x) =>
      [5, 11, 17].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="currentColor" stroke="none" />),
    )}
    <circle cx="12" cy="22" r="1.3" fill="currentColor" stroke="none" />
  </>
);
const SPEAKER = (
  <>
    <path d="M4 9v6h4l5 4V5L8 9z" />
    <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
  </>
);

/** Set up a fake call: who "calls" and when. */
export function FakeCallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s, f, lang } = useI18n();
  const [name, setName] = useState("");
  const [delay, setDelay] = useState(10);
  useEffect(() => {
    if (open) setName(savedCallerName() ?? s.fakeCall.defaultName);
  }, [open, s.fakeCall.defaultName]);

  return (
    <Sheet open={open} onClose={onClose} title={s.fakeCall.title}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          startFakeCall(name.trim() || s.fakeCall.defaultName, delay, { text: s.fakeCall.voice, lang });
          onClose();
        }}
      >
        <p className="text-[15px] text-ink-2">{s.fakeCall.pitch}</p>
        <Field label={s.fakeCall.nameLabel} maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
        <fieldset>
          <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.fakeCall.whenLabel}</legend>
          <div className="grid grid-cols-4 gap-2">
            {DELAYS.map((d) => (
              <label
                key={d}
                className={`flex h-12 cursor-pointer items-center justify-center rounded-[var(--radius-soft)] border text-[15px] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-turmeric-bright ${
                  delay === d ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                }`}
              >
                <input type="radio" name="delay" checked={delay === d} onChange={() => setDelay(d)} className="sr-only" />
                {d === 0 ? s.fakeCall.now : d < 60 ? f(s.fakeCall.sec, { n: d }) : s.fakeCall.oneMin}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="text-[14px] text-muted">{s.fakeCall.hint}</p>
        <Button type="submit" size="lg" block>
          {s.fakeCall.start}
        </Button>
      </form>
    </Sheet>
  );
}

/** The ringing and in-call screens. Plain and generic, like a phone's own call screen. */
export function FakeCallScreen() {
  const { s } = useI18n();
  const call = useFakeCall();
  const now = useNow(1000);
  const [pressed, setPressed] = useState<Record<string, boolean>>({});
  useEffect(() => setPressed({}), [call.phase]);
  if (call.phase !== "ringing" && call.phase !== "talking") return null;

  const secs = Math.max(0, Math.floor((now - call.answeredAt) / 1000));
  const timer = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  const initials = call.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={call.name}
      className="fixed inset-0 z-[70] flex flex-col items-center justify-between bg-gradient-to-b from-[#1f2b38] to-[#0d1319] px-6 pb-[max(3rem,env(safe-area-inset-bottom))] pt-[max(4rem,env(safe-area-inset-top))] text-white"
    >
      <div className="flex flex-col items-center text-center">
        <p className="text-[15px] text-white/70">{call.phase === "ringing" ? s.fakeCall.incoming : timer}</p>
        <p className="mt-3 text-[34px] font-semibold leading-tight">{call.name}</p>
        <p className="mt-1 text-[15px] text-white/60">{s.fakeCall.mobile}</p>
        <div className="mt-10 grid h-24 w-24 place-items-center rounded-full bg-white/15 text-[34px] font-semibold">{initials}</div>
      </div>

      {call.phase === "ringing" ? (
        <div className="flex w-full max-w-[22rem] justify-between">
          <RoundButton label={s.fakeCall.decline} tone="bg-[#e5484d]" onClick={endFakeCall} down />
          <RoundButton label={s.fakeCall.accept} tone="bg-[#30a46c]" onClick={answerFakeCall} />
        </div>
      ) : (
        <div className="flex w-full max-w-[22rem] flex-col items-center gap-10">
          <div className="grid w-full grid-cols-3 gap-6">
            {(
              [
                [s.fakeCall.mute, MUTE],
                [s.fakeCall.keypad, KEYPAD],
                [s.fakeCall.speaker, SPEAKER],
              ] as const
            ).map(([label, icon]) => (
              <button
                key={label}
                type="button"
                onClick={() => setPressed((p) => ({ ...p, [label]: !p[label] }))}
                className="flex flex-col items-center gap-2 text-[13px] text-white/80"
              >
                <span
                  className={`grid h-16 w-16 place-items-center rounded-full ${pressed[label] ? "bg-white text-[#1f2b38]" : "bg-white/15 text-white"}`}
                >
                  <svg
                    width="26"
                    height="26"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {icon}
                  </svg>
                </span>
                {label}
              </button>
            ))}
          </div>
          <RoundButton label={s.fakeCall.end} tone="bg-[#e5484d]" onClick={endFakeCall} down />
        </div>
      )}
    </div>
  );
}

function RoundButton({ label, tone, onClick, down = false }: { label: string; tone: string; onClick: () => void; down?: boolean }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-2 text-[14px] text-white/85">
      <span className={`grid h-[72px] w-[72px] place-items-center rounded-full ${tone}`}>
        <PhoneIcon size={30} className={down ? "rotate-[135deg]" : ""} />
      </span>
      {label}
    </button>
  );
}
