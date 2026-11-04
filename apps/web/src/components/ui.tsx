import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { useNavigate } from "react-router";
import { useI18n } from "../lib/i18n";
import { BackIcon } from "./Icons";

type Tone = "ink" | "thread" | "leaf" | "quiet" | "outline";

const tones: Record<Tone, string> = {
  ink: "bg-ink text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_8px_18px_-10px_rgb(29_35_80/0.7)] hover:bg-ink-2 disabled:bg-ink/40 disabled:shadow-none",
  thread:
    "bg-thread text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_8px_18px_-10px_rgb(158_31_42/0.7)] hover:bg-thread-deep disabled:bg-thread/40 disabled:shadow-none",
  leaf: "bg-leaf text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_8px_18px_-10px_rgb(46_122_87/0.7)] hover:brightness-95 disabled:bg-leaf/40 disabled:shadow-none",
  quiet: "bg-transparent text-ink hover:bg-ink/5 disabled:text-muted",
  outline: "bg-card text-ink border border-line shadow-[0_1px_2px_rgb(29_35_80/0.05)] hover:border-ink/30 disabled:text-muted",
};

export function buttonClasses(tone: Tone = "ink", size: "md" | "lg" | "sm" = "md", block = false): string {
  const sizes = {
    sm: "h-9 px-3 text-[15px]",
    md: "h-12 px-5 text-base",
    lg: "h-14 px-6 text-lg",
  };
  return `inline-flex items-center justify-center gap-2 rounded-[var(--radius-soft)] font-semibold transition-[transform,background-color,border-color] duration-150 active:scale-[0.98] disabled:active:scale-100 ${sizes[size]} ${tones[tone]} ${block ? "w-full" : ""}`;
}

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    tone?: Tone;
    size?: "md" | "lg" | "sm";
    block?: boolean;
    busy?: boolean;
  }
>(function Button({ tone = "ink", size = "md", block, busy, className = "", children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} disabled={disabled || busy} className={`${buttonClasses(tone, size, block)} ${className}`} {...rest}>
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
});

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="loading"
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
    />
  );
}

export const Field = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & {
    label: string;
    error?: string;
    hint?: string;
  }
>(function Field({ label, error, hint, className = "", ...rest }, ref) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-[15px] font-medium text-ink">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        aria-invalid={!!error}
        aria-describedby={describedBy}
        className={`h-12 rounded-[var(--radius-soft)] border bg-card px-4 text-base text-ink shadow-[0_1px_2px_rgb(29_35_80/0.04)] outline-none transition-[border-color,box-shadow] placeholder:text-muted/70 focus:border-ink focus:ring-4 focus:ring-ink/10 ${error ? "border-thread" : "border-line"}`}
        {...rest}
      />
      {error ? (
        <p id={`${id}-err`} className="text-sm text-thread">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export function SelectField({
  label,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[15px] font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        className="h-12 rounded-[var(--radius-soft)] border border-line bg-card px-3 text-base text-ink outline-none focus:border-ink focus:ring-4 focus:ring-ink/10"
        {...rest}
      >
        {children}
      </select>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  const styles = {
    info: "bg-ink/5 text-ink",
    warn: "bg-turmeric-wash text-[#7a5208]",
    error: "bg-thread-wash text-thread-deep",
    ok: "bg-leaf-wash text-leaf",
  };
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-[var(--radius-soft)] px-4 py-3 text-[15px] ${styles[tone]}`}>
      {children}
    </div>
  );
}

/** Page frame inside the app: title row with optional back button and action. */
export function Page({ title, back, action, children }: { title: string; back?: boolean; action?: ReactNode; children: ReactNode }) {
  const nav = useNavigate();
  const { s } = useI18n();
  return (
    <div className="mx-auto w-full max-w-[34rem] px-5 pb-8 pt-4">
      <header className="mb-5 flex min-h-11 items-center gap-2">
        {back ? (
          <button
            onClick={() => nav(-1)}
            className="-ml-2 grid h-11 w-11 place-items-center rounded-full text-ink hover:bg-ink/5"
            aria-label={s.back}
          >
            <BackIcon />
          </button>
        ) : null}
        <h1 className="flex-1 text-[28px] font-bold leading-tight tracking-[-0.015em]">{title}</h1>
        {action}
      </header>
      {children}
    </div>
  );
}

export function LanguageSwitch() {
  const { lang, setLang } = useI18n();
  return (
    <div className="inline-flex rounded-full border border-line bg-card p-1 text-sm" role="group" aria-label="Language / ভাষা">
      {(["en", "bn"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`rounded-full px-3 py-1 font-medium ${lang === l ? "bg-ink text-white" : "text-muted"}`}
        >
          {l === "bn" ? (
            // The phone's own Bangla font: this one word must not pull a 70 KB web font into English pages.
            <span lang="bn" style={lang === "bn" ? undefined : { fontFamily: "system-ui, sans-serif" }}>
              বাংলা
            </span>
          ) : (
            "English"
          )}
        </button>
      ))}
    </div>
  );
}

/** A bottom sheet / dialog using the native <dialog> element (focus trap and Esc for free). */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { s } = useI18n();
  return open ? (
    <dialog
      open
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="sheet-in safe-bottom max-h-[92dvh] w-full max-w-[34rem] overflow-y-auto rounded-t-[28px] bg-paper px-5 pb-6 pt-3 shadow-[var(--shadow-float)] sm:rounded-[28px]">
        <div aria-hidden="true" className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-ink/15" />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="rounded-full px-3 py-1 text-[15px] text-muted hover:bg-ink/5">
            {s.close}
          </button>
        </div>
        {children}
      </div>
    </dialog>
  ) : null;
}

/** Soft, distinct colours for people, always the same colour for the same name. */
const AVATARS = [
  "bg-[#e6e8fb] text-[#2b3486]",
  "bg-[#fde6e2] text-[#9e2f1f]",
  "bg-[#e0f1e8] text-[#22654a]",
  "bg-[#fbeed6] text-[#7a5208]",
  "bg-[#eee4f8] text-[#5b2f8a]",
  "bg-[#ddeff5] text-[#1f5d74]",
];

export function Initials({ name, className = "" }: { name: string; className?: string }) {
  // A caller-given background (e.g. "not alerted yet") keeps the old white-on-colour look.
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const colour = className.includes("bg-") ? "text-white" : AVATARS[h % AVATARS.length];
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => [...w][0] ?? "")
    .join("");
  return (
    <span
      aria-hidden="true"
      className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-[15px] font-semibold ring-2 ring-white ${colour} ${className}`}
    >
      {letters.toUpperCase()}
    </span>
  );
}
