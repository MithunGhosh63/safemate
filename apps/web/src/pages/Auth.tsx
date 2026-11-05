import type { Me } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Button, buttonClasses, Field, LanguageSwitch, Notice } from "../components/ui";
import { post } from "../lib/api";
import { fieldError, useI18n } from "../lib/i18n";
import { AgreeLine } from "../components/AgreeLine";
import { afterAuth, keys, usePublicConfig } from "../lib/queries";

function Logo() {
  return (
    <svg width="56" height="56" viewBox="0 0 512 512" aria-hidden="true">
      <defs>
        <linearGradient id="sm-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5B2BB5" />
          <stop offset="1" stopColor="#E2457A" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="url(#sm-logo)" />
      <circle
        cx="256"
        cy="256"
        r="146"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="22"
        strokeLinecap="round"
        strokeDasharray="34 27.16"
      />
      <circle cx="256" cy="256" r="74" fill="#FFFFFF" />
    </svg>
  );
}

function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="safe-top mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-6 pb-10 pt-6">
      <div className="mb-10 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-3" aria-label="SafeMate">
          <Logo />
          <span className="text-xl font-bold">SafeMate</span>
        </Link>
        <LanguageSwitch />
      </div>
      {children}
    </div>
  );
}

export function Welcome() {
  const { s } = useI18n();
  return (
    <AuthFrame>
      <div className="flex flex-1 flex-col">
        <h1 className="text-[32px] font-bold leading-tight tracking-[-0.015em]">{s.auth.welcomeTitle}</h1>
        <p className="mt-4 max-w-[36ch] text-[17px] text-ink-2">{s.auth.welcomeBody}</p>

        {/* the trusted circle, stitched together: SOS at the centre, her people around it */}
        <div
          className="hero-ink relative my-8 grid h-60 place-items-center overflow-hidden rounded-[28px] shadow-[var(--shadow-float)]"
          aria-hidden="true"
        >
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 320 240" preserveAspectRatio="xMidYMid slice">
            {[62, 96].map((r) => (
              <circle
                key={r}
                cx="160"
                cy="120"
                r={r}
                fill="none"
                stroke="white"
                strokeOpacity="0.12"
                strokeWidth="2"
                strokeDasharray="6 7"
              />
            ))}
            {[
              [160 + 96 * Math.cos(-2.4), 120 + 96 * Math.sin(-2.4), "#e6e8fb", "#2b3486"],
              [160 + 96 * Math.cos(-0.5), 120 + 96 * Math.sin(-0.5), "#e0f1e8", "#22654a"],
              [160 + 96 * Math.cos(1.25), 120 + 96 * Math.sin(1.25), "#fbeed6", "#7a5208"],
            ].map(([x, y, bg, fg], k) => (
              <g key={k}>
                <line x1="160" y1="120" x2={x} y2={y} stroke="#ff6b74" strokeWidth="2.5" strokeDasharray="7 6" strokeLinecap="round" />
                <circle cx={x} cy={y} r="17" fill={bg as string} stroke="white" strokeWidth="3" />
                <circle cx={x} cy={(y as number) - 4} r="5" fill={fg as string} />
                <path d={`M ${(x as number) - 8} ${(y as number) + 9} a 8 7 0 0 1 16 0`} fill={fg as string} />
              </g>
            ))}
          </svg>
          <span
            className="relative grid h-[84px] w-[84px] place-items-center rounded-full text-[24px] font-bold tracking-[0.04em] text-white"
            style={{
              background: "radial-gradient(circle at 38% 30%, #ee5a63 0%, #c62a35 58%, #9e1f2a 100%)",
              boxShadow: "inset 0 2px 1px rgb(255 255 255 / 0.28), 0 14px 30px -10px rgb(198 42 53 / 0.9)",
            }}
          >
            SOS
          </span>
        </div>

        <div className="mt-auto flex flex-col gap-3">
          <Link to="/register" className={buttonClasses("ink", "lg", true)}>
            {s.auth.createAccount}
          </Link>
          <Link to="/login" className={buttonClasses("outline", "lg", true)}>
            {s.auth.logIn}
          </Link>
          <p className="mt-2 text-center text-sm text-muted">{s.auth.privacyNote}</p>
        </div>
      </div>
    </AuthFrame>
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
