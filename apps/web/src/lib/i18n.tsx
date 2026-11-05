import type { Language } from "@safemate/shared/constants";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError } from "./api";
import { bn, en, type Strings } from "./strings";

const DICTS: Record<Language, Strings> = { bn, en };
const STORAGE_KEY = "sm_lang";

function readStored(): Language {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "bn" || v === "en") return v;
  } catch {
    /* storage can be unavailable (private mode) */
  }
  return "en";
}

type Vars = Record<string, string | number>;

interface I18n {
  lang: Language;
  setLang: (l: Language) => void;
  s: Strings;
  /** fill {placeholders} */
  f: (template: string, vars?: Vars) => string;
  errorText: (err: unknown) => string;
  /** locale for Intl formatting (Bangla digits in bn) */
  locale: string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Language>(readStored);

  const setLang = useCallback((l: Language) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<I18n>(() => {
    const s = DICTS[lang];
    const locale = lang === "bn" ? "bn-BD" : "en-GB";
    const nf = new Intl.NumberFormat(locale);
    const f = (template: string, vars: Vars = {}) =>
      template
        // "{name}-এর": keep the Bangla suffix on the same line as the name (U+2060 word joiner).
        .replace(/\}-/g, "}-\u2060")
        .replace(/\{(\w+)\}/g, (_, k: string) => {
        const v = vars[k];
        if (v === undefined) return `{${k}}`;
        return typeof v === "number" ? nf.format(v) : v;
      });
    const errorText = (err: unknown) => {
      const code = err instanceof ApiError ? err.code : "unknown";
      return (s.errors as Record<string, string>)[code] ?? s.errors.unknown;
    };
    return { lang, setLang, s, f, errorText, locale };
  }, [lang, setLang]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n outside provider");
  return v;
}

/** Field error text from an ApiError (validation codes -> words). */
export function fieldError(i: I18n, err: unknown, field: string): string | undefined {
  if (!(err instanceof ApiError)) return undefined;
  const code = err.fields[field];
  if (!code) return undefined;
  return (i.s.errors as Record<string, string>)[code] ?? i.s.errors.unknown;
}

/** "3 minutes ago" / "৩ মিনিট আগে" */
export function useRelativeTime() {
  const { locale } = useI18n();
  return useCallback(
    (iso: string | null | undefined, now = Date.now()) => {
      if (!iso) return "";
      const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
      // Only past times are shown here. A moment "in the future" comes from a `now` that is a few
      // seconds old, or a phone clock slightly ahead: it means "just now", not "in 1 second".
      const diff = Math.min(0, (Date.parse(iso) - now) / 1000);
      const abs = Math.abs(diff);
      if (abs < 45) return rtf.format(Math.round(diff), "second");
      if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
      if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
      return rtf.format(Math.round(diff / 86400), "day");
    },
    [locale],
  );
}

export function useDateTime() {
  const { locale } = useI18n();
  return useCallback(
    (iso: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)),
    [locale],
  );
}

/** Join names: "Rima, Hasan and Nadia" */
export function useNameList() {
  const { locale } = useI18n();
  return useCallback(
    (names: string[]) => new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names),
    [locale],
  );
}
