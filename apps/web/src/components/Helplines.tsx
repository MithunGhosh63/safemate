import { Link } from "react-router";
import { useI18n } from "../lib/i18n";
import { PhoneIcon } from "./Icons";
import { Sheet } from "./ui";

/** National toll-free numbers in Bangladesh (checked November 2026). Works offline: nothing is fetched. */
const NUMBERS = ["999", "109", "1098", "16430"] as const;

export function HelplinesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s } = useI18n();
  return (
    <Sheet open={open} onClose={onClose} title={s.helplines.title}>
      <p className="mb-3 text-[15px] text-ink-2">{s.helplines.intro}</p>
      <ul className="flex flex-col gap-2">
        {NUMBERS.map((n) => (
          <li key={n}>
            <a href={`tel:${n}`} className="surface flex items-center gap-4 px-4 py-3 transition-transform active:scale-[0.99]">
              <span
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${n === "999" ? "bg-thread" : "bg-brand"} text-white`}
              >
                <PhoneIcon size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[22px] font-bold leading-tight tracking-wide">{n}</span>
                <span className="block text-[15px] font-semibold">{s.helplines.items[n].name}</span>
                <span className="block text-[14px] text-muted">{s.helplines.items[n].what}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <Link
        to="/guides"
        onClick={onClose}
        className="mt-4 flex min-h-12 items-center justify-between gap-3 rounded-[var(--radius-soft)] border border-line bg-card px-4 py-3"
      >
        <span>
          <span className="block text-[16px] font-semibold">{s.helplines.guides}</span>
          <span className="block text-[14px] text-muted">{s.helplines.guidesHint}</span>
        </span>
        <span aria-hidden="true" className="text-[20px] text-muted">
          ›
        </span>
      </Link>
      <p className="mt-3 text-[13px] text-muted">{s.helplines.note}</p>
    </Sheet>
  );
}
