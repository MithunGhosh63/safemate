import type { Me } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Button, buttonClasses, Field, LanguageSwitch, Notice } from "../components/ui";
import { post } from "../lib/api";
import { fieldError, useI18n } from "../lib/i18n";
import { AgreeLine } from "../components/AgreeLine";
import { PeopleIcon, ShieldIcon, TripIcon } from "../components/Icons";
import { afterAuth, keys, usePublicConfig } from "../lib/queries";

/** The SafeMate shield (from the brand logo). Its see-through gaps draw the face, so it sits on light colours. */
function Logo({ size = 44 }: { size?: number }) {
  return <img src="/brand/shield.webp" width={size} height={size} alt="" className="shrink-0" />;
}

function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-[-0.01em] ${className}`}>
      <span className="text-ink">Safe</span>
      <span className="text-brand">Mate</span>
    </span>
  );
}

function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="safe-top mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-6 pb-10 pt-6">
      <div className="mb-10 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5" aria-label="SafeMate">
          <Logo />
          <Wordmark className="text-[22px]" />
        </Link>
        <LanguageSwitch />
      </div>
      {children}
    </div>
  );
}

const FEATURE_ICONS = [ShieldIcon, TripIcon, PeopleIcon];

/** First screen: the brand on violet, three lines on what SafeMate does, then one way in. */
export function Welcome() {
  const { s } = useI18n();
  return (
    <div className="flex min-h-dvh flex-col">
      <section className="hero-ink safe-top px-6 pb-16 pt-5 text-white">
        <div className="mx-auto max-w-[30rem]">
          <div className="flex justify-end">
            <LanguageSwitch />
          </div>
          <div className="mt-4 flex flex-col items-center text-center">
            <img src="/brand/shield-white.webp" width={112} height={112} alt="" />
            <h1 className="mt-3 text-[36px] font-bold leading-tight tracking-[-0.015em]">SafeMate</h1>
            <p className="mt-1 text-[17px] text-white/90">{s.auth.tagline}</p>
          </div>
        </div>
      </section>
      <section className="relative -mt-8 flex flex-1 flex-col rounded-t-[32px] bg-card px-6 pb-10 pt-8">
        <div className="mx-auto flex w-full max-w-[30rem] flex-1 flex-col">
          <ul className="flex flex-col gap-5">
            {s.auth.features.map((ft, k) => {
              const Icon = FEATURE_ICONS[k] ?? ShieldIcon;
              return (
                <li key={ft.title} className="flex items-start gap-4">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand-wash text-brand">
                    <Icon size={22} />
                  </span>
                  <span className="pt-0.5">
                    <span className="block text-[17px] font-semibold leading-snug">{ft.title}</span>
                    <span className="block text-[15px] text-muted">{ft.body}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="mt-auto flex flex-col gap-3 pt-10">
            <Link to="/register" className={buttonClasses("ink", "lg", true)}>
              {s.auth.getStarted}
            </Link>
            <p className="text-center text-[15px] text-ink-2">
              {s.auth.haveAccount}{" "}
              <Link to="/login" className="font-semibold text-brand underline-offset-4 hover:underline">
                {s.auth.logIn}
              </Link>
            </p>
            <p className="mt-1 text-center text-sm text-muted">{s.auth.privacyNote}</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function useAuthSubmit(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => post<{ me: Me }>(path, body),
    onSuccess: ({ me }) => {
      // The guest-only guard redirects as soon as the user is known.
      afterAuth.path = path.endsWith("register") ? "/setup" : "/";
      qc.setQueryData(keys.me, me);
    },
  });
}

export function Register() {
  const i = useI18n();
  const { s, lang } = i;
  const m = useAuthSubmit("/auth/register");
  const [form, setForm] = useState({ name: "", phone: "", password: "" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate({ ...form, language: lang });
  };
  const err = m.error;
  const general = err && !Object.keys((err as { fields?: object }).fields ?? {}).length ? i.errorText(err) : null;
  return (
    <AuthFrame>
      <h1 className="mb-6 text-[28px] font-bold">{s.auth.createTitle}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field
          label={s.auth.name}
          autoComplete="name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          error={fieldError(i, err, "name")}
          required
        />
        <Field
          label={s.auth.phone}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="01712-345678"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
          error={fieldError(i, err, "phone")}
          required
        />
        <Field
          label={s.auth.password}
          type="password"
          autoComplete="new-password"
          hint={s.auth.passwordHint}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          error={fieldError(i, err, "password")}
          required
        />
        {general ? <Notice tone="error">{general}</Notice> : null}
        <AgreeLine className="mt-1" />
        <Button type="submit" size="lg" block busy={m.isPending} className="mt-1">
          {s.auth.createAccount}
        </Button>
      </form>
      <p className="mt-6 text-center text-[15px] text-muted">
        {s.auth.haveAccount}{" "}
        <Link to="/login" className="font-semibold text-ink underline underline-offset-4">
          {s.auth.logIn}
        </Link>
      </p>
    </AuthFrame>
  );
}

export function Login() {
  const i = useI18n();
  const { s } = i;
  const m = useAuthSubmit("/auth/login");
  const smsEnabled = usePublicConfig().data?.smsEnabled ?? false;
  const [form, setForm] = useState({ phone: "", password: "" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(form);
  };
  const err = m.error;
  const general = err && !Object.keys((err as { fields?: object }).fields ?? {}).length ? i.errorText(err) : null;
  return (
    <AuthFrame>
      <h1 className="mb-6 text-[28px] font-bold">{s.auth.logInTitle}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field
          label={s.auth.phone}
          type="tel"
          inputMode="tel"
          autoComplete="username"
          placeholder="01712-345678"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
          error={fieldError(i, err, "phone")}
          required
        />
        <Field
          label={s.auth.password}
          type="password"
          autoComplete="current-password"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          error={fieldError(i, err, "password")}
          required
        />
        {general ? <Notice tone="error">{general}</Notice> : null}
        <Button type="submit" size="lg" block busy={m.isPending} className="mt-2">
          {s.auth.logIn}
        </Button>
      </form>
      {smsEnabled ? (
        <p className="mt-4 text-center">
          <Link to="/reset" className="text-[15px] font-medium text-ink-2 underline underline-offset-4">
            {s.auth.forgot}
          </Link>
        </p>
      ) : null}
      <p className="mt-6 text-center text-[15px] text-muted">
        {s.auth.noAccount}{" "}
        <Link to="/register" className="font-semibold text-ink underline underline-offset-4">
          {s.auth.createAccount}
        </Link>
      </p>
    </AuthFrame>
  );
}

/** Forgot password: a code by SMS, then a new password. */
export function Reset() {
  const i = useI18n();
  const { s, f } = i;
  const config = usePublicConfig();
  const [phone, setPhone] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [form, setForm] = useState({ code: "", newPassword: "" });
  const [wait, setWait] = useState(0);
  const [useCode, setUseCode] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const request = useMutation({
    mutationFn: () => post<{ ok: true }>("/auth/reset/request", { phone }),
    onSuccess: () => {
      setStep("code");
      setWait(60);
    },
  });
  const confirm = useAuthSubmit("/auth/reset/confirm");
  const err = step === "phone" ? request.error : confirm.error;
  const general = err && !Object.keys((err as { fields?: object }).fields ?? {}).length ? i.errorText(err) : null;

  // Without SMS (or by choice): the recovery code she wrote down.
  if (useCode || (config.data && !config.data.smsEnabled)) {
    return (
      <AuthFrame>
        <h1 className="mb-2 text-[28px] font-bold">{s.auth.resetTitle}</h1>
        <RecoverForm />
        {config.data?.smsEnabled ? (
          <p className="mt-4 text-center">
            <button type="button" onClick={() => setUseCode(false)} className="font-semibold text-ink underline underline-offset-4">
              {s.recovery.useSms}
            </button>
          </p>
        ) : null}
        <p className="mt-6 text-center">
          <Link to="/login" className="font-semibold text-ink underline underline-offset-4">
            {s.auth.backToLogin}
          </Link>
        </p>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <h1 className="mb-2 text-[28px] font-bold">{s.auth.resetTitle}</h1>
      {step === "phone" ? (
        <form
          className="mt-4 flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            request.mutate();
          }}
        >
          <p className="text-[16px] text-ink-2">{s.auth.resetIntro}</p>
          <Field
            label={s.auth.phone}
            type="tel"
            inputMode="tel"
            autoComplete="username"
            placeholder="01712-345678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={fieldError(i, request.error, "phone")}
            required
          />
          {general ? <Notice tone="error">{general}</Notice> : null}
          <Button type="submit" size="lg" block busy={request.isPending} disabled={!phone.trim()}>
            {s.auth.sendCode}
          </Button>
        </form>
      ) : null}
      {step === "phone" ? (
        <p className="mt-4 text-center">
          <button type="button" onClick={() => setUseCode(true)} className="font-semibold text-ink underline underline-offset-4">
            {s.recovery.useCode}
          </button>
        </p>
      ) : (
        <form
          className="mt-4 flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            confirm.mutate({ phone, code: form.code, newPassword: form.newPassword });
          }}
        >
          <Notice tone="ok">{s.auth.codeSent}</Notice>
          <Field
            label={s.auth.code}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\D/g, "") })}
            error={fieldError(i, confirm.error, "code")}
            required
          />
          <Field
            label={s.auth.newPassword}
            type="password"
            autoComplete="new-password"
            hint={s.auth.passwordHint}
            value={form.newPassword}
            onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
            error={fieldError(i, confirm.error, "newPassword")}
            required
          />
          {general ? <Notice tone="error">{general}</Notice> : null}
          <Button type="submit" size="lg" block busy={confirm.isPending} disabled={form.code.length !== 6 || !form.newPassword}>
            {s.auth.resetSubmit}
          </Button>
          <button
            type="button"
            disabled={wait > 0 || request.isPending}
            onClick={() => request.mutate()}
            className="h-11 text-[15px] font-medium text-muted underline underline-offset-4 disabled:no-underline disabled:opacity-60"
          >
            {wait > 0 ? f(s.auth.resendIn, { sec: wait }) : s.auth.resend}
          </button>
        </form>
      )}
      <p className="mt-6 text-center">
        <Link to="/login" className="text-[15px] font-semibold text-ink underline underline-offset-4">
          {s.auth.backToLogin}
        </Link>
      </p>
    </AuthFrame>
  );
}

/** Forgot password without SMS: phone + recovery code + new password. */
function RecoverForm() {
  const i = useI18n();
  const { s } = i;
  const m = useAuthSubmit("/auth/recover");
  const [form, setForm] = useState({ phone: "", code: "", newPassword: "" });
  const general = m.error && !Object.keys((m.error as { fields?: object }).fields ?? {}).length ? i.errorText(m.error) : null;
  return (
    <form
      className="mt-4 flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate(form);
      }}
    >
      <p className="text-[16px] text-ink-2">{s.recovery.intro}</p>
      <Field
        label={s.auth.phone}
        type="tel"
        inputMode="tel"
        autoComplete="username"
        placeholder="01712-345678"
        value={form.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
        error={fieldError(i, m.error, "phone")}
        required
      />
      <Field
        label={s.recovery.codeLabel}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="ABCD-EFGH-JKMN-PQRS"
        value={form.code}
        onChange={(e) => setForm({ ...form, code: e.target.value })}
        error={fieldError(i, m.error, "code")}
        required
      />
      <Field
        label={s.auth.newPassword}
        type="password"
        autoComplete="new-password"
        hint={s.auth.passwordHint}
        value={form.newPassword}
        onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
        error={fieldError(i, m.error, "newPassword")}
        required
      />
      {general ? <Notice tone="error">{general}</Notice> : null}
      <Button type="submit" size="lg" block busy={m.isPending} disabled={!form.phone.trim() || !form.code.trim() || !form.newPassword}>
        {s.auth.resetSubmit}
      </Button>
    </form>
  );
}
