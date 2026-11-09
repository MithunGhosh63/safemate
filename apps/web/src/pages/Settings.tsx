import type { Me } from "@safemate/shared/types";
import { askForMicrophone, recordingMime } from "../lib/audioEvidence";
import { smsNameFor } from "@safemate/shared/text";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { SessionsSection, sessionsKey } from "../components/Sessions";
import { Button, Field, Initials, LanguageSwitch, Notice, Page } from "../components/ui";
import { FeedIcon, HistoryIcon, ShieldIcon } from "../components/Icons";
import type { AdminFeed } from "@safemate/shared/types";
import { useQuery } from "@tanstack/react-query";
import { formatBdPhone } from "@safemate/shared/phone";
import { ApiError, del, get, patch, post, put } from "../lib/api";
import { fieldError, useDateTime, useI18n } from "../lib/i18n";
import { clearOffline } from "../lib/offline";
import { pushSupport, subscribeToPush } from "../lib/push";
import { setQuickExit, useQuickExit } from "../lib/quickExit";
import { askMotionPermission, motionSupported, setShakeSos, useShakeSos } from "../lib/shake";
import { keys, useMe, usePublicConfig } from "../lib/queries";
import { CheckinSettings } from "../components/Checkin";

/** History moved here from the bottom menu (the feed took its place), with her posts next to it. */
function LinkRows({ isAdmin }: { isAdmin: boolean }) {
  const { s, f } = useI18n();
  const review = useQuery({
    queryKey: ["feed", "admin"],
    queryFn: async () => (await get<{ feed: AdminFeed }>("/admin/feed")).feed,
    enabled: isAdmin,
  });
  const rows = [
    { to: "/history", title: s.feed.historyRow, sub: s.feed.historySub, Icon: HistoryIcon },
    { to: "/feed/mine", title: s.feed.mineRow, sub: s.feed.mineSub, Icon: FeedIcon },
    ...(isAdmin
      ? [
          {
            to: "/admin/feed",
            title: s.feed.reviewRow,
            sub: f(s.feed.reviewSub, { n: review.data?.pending.length ?? 0 }),
            Icon: ShieldIcon,
          },
        ]
      : []),
  ];
  return (
    <div className="surface mb-4 px-3 py-1.5">
      {rows.map(({ to, title, sub, Icon }, i) => (
        <Link key={to} to={to} className={`flex items-center gap-3 px-2 py-3 ${i ? "border-t border-line" : ""}`}>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-wash text-brand-deep" aria-hidden="true">
            <Icon size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{title}</span>
            <span className="block text-[14px] text-muted">{sub}</span>
          </span>
          <span className="text-[22px] text-faint" aria-hidden="true">
            ›
          </span>
        </Link>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="surface mb-4 px-5 py-5">
      <h2 className="mb-4 text-[18px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Choice<T extends number>({
  label,
  value,
  options,
  render,
  onChange,
}: {
  label: string;
  value: T;
  options: T[];
  render: (v: T) => string;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="mb-5">
      <legend className="mb-2 text-[15px] font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={o === value}
            onClick={() => onChange(o)}
            className={`h-10 min-w-12 rounded-full border px-4 text-[15px] font-medium ${
              o === value ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
            }`}
          >
            {render(o)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Settings() {
  const i = useI18n();
  const { s, f } = i;
  const me = useMe().data!;
  const qc = useQueryClient();
  const nav = useNavigate();

  const update = useMutation({
    mutationFn: (
      body: Partial<{
        name: string;
        smsName: string;
        language: string;
        escalateAfterSec: number;
        initialNotifyCount: number;
        recordAudio: boolean;
        showSafetyScore: boolean;
      }>,
    ) => patch<{ me: Me }>("/me", body),
    onSuccess: (d) => qc.setQueryData(keys.me, d.me),
  });

  const [name, setName] = useState(me.name);
  const [smsName, setSmsName] = useState(me.smsName ?? "");
  const smsNameMissing = !smsNameFor(me.name, me.smsName);
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [pwDone, setPwDone] = useState(false);
  const changePw = useMutation({
    mutationFn: () => post("/auth/password", pw),
    onSuccess: () => {
      setPw({ currentPassword: "", newPassword: "" });
      setPwDone(true);
      void qc.invalidateQueries({ queryKey: sessionsKey }); // a new password signs out everywhere else
    },
  });

  const logout = useMutation({
    mutationFn: () => post("/auth/logout"),
    onSettled: () => {
      clearOffline();
      qc.clear();
      qc.setQueryData(keys.me, null);
      nav("/", { replace: true });
    },
  });

  const [delPw, setDelPw] = useState("");
  const remove = useMutation({
    mutationFn: () => del("/me", { password: delPw }),
    onSuccess: () => {
      clearOffline();
      qc.clear();
      qc.setQueryData(keys.me, null);
      nav("/", { replace: true });
    },
  });

  const [micDenied, setMicDenied] = useState(false);
  const [pushState, setPushState] = useState<"idle" | "on" | "blocked" | "unsupported" | "error">(
    pushSupport() === "unsupported" ? "unsupported" : pushSupport() === "denied" ? "blocked" : "idle",
  );
  const enablePush = async () => {
    try {
      const { publicKey } = await get<{ publicKey: string | null }>("/push/public-key");
      if (!publicKey) return setPushState("error");
      const sub = await subscribeToPush(publicKey);
      if (!sub) return setPushState("blocked");
      await post("/me/push", sub);
      setPushState("on");
    } catch {
      setPushState("error");
    }
  };

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && name.trim() !== me.name) update.mutate({ name: name.trim() });
  };
  const saveSmsName = (e: FormEvent) => {
    e.preventDefault();
    if (smsName.trim() !== (me.smsName ?? "")) update.mutate({ smsName: smsName.trim() });
  };

  return (
    <Page title={s.settings.title}>
      {/* Who is signed in, at a glance (as in the brand design). */}
      <div className="surface mb-4 flex items-center gap-4 px-5 py-4">
        <Initials name={me.name} className="!h-14 !w-14 !text-[18px]" />
        <div className="min-w-0">
          <p className="truncate text-[18px] font-semibold">{me.name}</p>
          <p className="text-[15px] text-muted">{formatBdPhone(me.phone)}</p>
        </div>
      </div>
      <LinkRows isAdmin={me.isAdmin} />
      <Section title={s.settings.profile}>
        <form onSubmit={saveName} className="flex items-end gap-2">
          <Field label={s.auth.name} value={name} onChange={(e) => setName(e.target.value)} className="flex-1" />
          <Button type="submit" tone="outline" busy={update.isPending && update.variables?.name !== undefined}>
            {s.save}
          </Button>
        </form>
        <form onSubmit={saveSmsName} className="mt-4 flex items-end gap-2">
          <Field
            label={s.settings.smsName}
            value={smsName}
            placeholder={smsNameFor(me.name, null) || undefined}
            autoComplete="off"
            onChange={(e) => setSmsName(e.target.value)}
            error={fieldError(i, update.variables?.smsName !== undefined ? update.error : null, "smsName")}
            className="flex-1"
          />
          <Button type="submit" tone="outline" busy={update.isPending && update.variables?.smsName !== undefined}>
            {s.save}
          </Button>
        </form>
        <p className="mt-1.5 text-sm text-muted">{s.settings.smsNameHint}</p>
        {smsNameMissing ? (
          <div className="mt-3">
            <Notice tone="warn">{s.settings.smsNameNeeded}</Notice>
          </div>
        ) : null}
        <VerifyPhone me={me} />
        <div className="mt-5">
          <p className="mb-2 text-[15px] font-medium">{s.settings.language}</p>
          <LanguageSwitch />
        </div>
      </Section>

      <Section title={s.settings.spreading}>
        <Choice
          label={s.settings.firstRound}
          value={me.settings.initialNotifyCount}
          options={[1, 2, 3]}
          render={(n) => new Intl.NumberFormat(i.locale).format(n)}
          onChange={(n) => update.mutate({ initialNotifyCount: n })}
        />
        <Choice
          label={s.settings.waitTime}
          value={me.settings.escalateAfterSec}
          options={[60, 120, 180, 300]}
          render={(sec) => f(s.settings.minutes, { n: sec / 60 })}
          onChange={(sec) => update.mutate({ escalateAfterSec: sec })}
        />
        <div className="flex items-center justify-between gap-3">
          <p className="text-[15px] font-medium">{s.settings.myNotifications}</p>
          {pushState === "on" ? (
            <span className="font-semibold text-leaf-ink">{s.settings.on}</span>
          ) : (
            <Button size="sm" tone="outline" onClick={() => void enablePush()} disabled={pushState === "unsupported"}>
              {s.settings.turnOn}
            </Button>
          )}
        </div>
        {pushState === "blocked" ? (
          <div className="mt-3">
            <Notice tone="warn">{s.invite.blocked}</Notice>
          </div>
        ) : null}
        {pushState === "unsupported" ? (
          <div className="mt-3">
            <Notice tone="warn">{s.invite.unsupported}</Notice>
          </div>
        ) : null}
        {pushState === "error" ? (
          <div className="mt-3">
            <Notice tone="warn">{s.invite.notConfigured}</Notice>
          </div>
        ) : null}
      </Section>

      <Section title={s.settings.scoreTitle}>
        <p className="text-[15px] text-ink-2">{s.settings.scoreBody}</p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-[15px] font-medium">
            {me.settings.showSafetyScore ? <span className="font-semibold text-leaf-ink">{s.settings.on}</span> : s.settings.off}
          </p>
          <Button
            size="sm"
            tone="outline"
            disabled={update.isPending}
            onClick={() => update.mutate({ showSafetyScore: !me.settings.showSafetyScore })}
          >
            {me.settings.showSafetyScore ? s.settings.turnOff : s.settings.turnOn}
          </Button>
        </div>
      </Section>

      <Section title={s.settings.audioTitle}>
        <p className="text-[15px] text-ink-2">{s.settings.audioBody}</p>
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-[15px] font-medium">{s.settings.audioLabel}</p>
          {me.settings.recordAudio ? (
            <span className="flex items-center gap-3">
              <span className="font-semibold text-leaf-ink">{s.settings.on}</span>
              <Button size="sm" tone="outline" onClick={() => update.mutate({ recordAudio: false })} disabled={update.isPending}>
                {s.settings.turnOff}
              </Button>
            </span>
          ) : (
            <Button
              size="sm"
              tone="outline"
              disabled={!recordingMime() || update.isPending}
              onClick={async () => {
                // Ask for the microphone now, not in the middle of an emergency.
                const ok = await askForMicrophone();
                setMicDenied(!ok);
                if (ok) update.mutate({ recordAudio: true });
              }}
            >
              {s.settings.turnOn}
            </Button>
          )}
        </div>
        {micDenied ? (
          <div className="mt-3">
            <Notice tone="warn">{s.settings.audioDenied}</Notice>
          </div>
        ) : null}
        {!recordingMime() ? (
          <div className="mt-3">
            <Notice tone="warn">{s.settings.audioUnsupported}</Notice>
          </div>
        ) : null}
        <p className="mt-3 text-[13.5px] text-muted">{s.settings.audioNote}</p>
      </Section>

      <PinSection me={me} />

      <ShakeSection />
      <QuickExitSection />

      <CheckinSettings me={me} Section={Section} />

      <Section title={s.settings.changePassword}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setPwDone(false);
            changePw.mutate();
          }}
        >
          <Field
            label={s.settings.currentPassword}
            type="password"
            autoComplete="current-password"
            value={pw.currentPassword}
            onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })}
            error={fieldError(i, changePw.error, "currentPassword")}
          />
          <Field
            label={s.settings.newPassword}
            type="password"
            autoComplete="new-password"
            hint={s.auth.passwordHint}
            value={pw.newPassword}
            onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
            error={fieldError(i, changePw.error, "newPassword")}
          />
          {changePw.error instanceof ApiError && !Object.keys(changePw.error.fields).length ? (
            <Notice tone="error">{i.errorText(changePw.error)}</Notice>
          ) : null}
          {pwDone ? <Notice tone="ok">{s.settings.passwordChanged}</Notice> : null}
          <Button type="submit" tone="outline" busy={changePw.isPending}>
            {s.settings.changePassword}
          </Button>
        </form>
      </Section>

      <RecoverySection me={me} />

      <SessionsSection />

      <MyDataSection />

      <Section title={s.settings.logOut}>
        <Button tone="outline" onClick={() => logout.mutate()} busy={logout.isPending}>
          {s.settings.logOut}
        </Button>
      </Section>

      <Section title={s.settings.deleteAccount}>
        <p className="mb-3 text-[15px] text-ink-2">{s.settings.deleteBody}</p>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            remove.mutate();
          }}
        >
          <Field
            label={s.settings.confirmPassword}
            type="password"
            autoComplete="current-password"
            value={delPw}
            onChange={(e) => setDelPw(e.target.value)}
          />
          {remove.error ? <Notice tone="error">{i.errorText(remove.error)}</Notice> : null}
          <Button type="submit" tone="thread" busy={remove.isPending} disabled={!delPw}>
            {s.settings.deleteForever}
          </Button>
        </form>
      </Section>

      <p className="mt-2 flex justify-center gap-5 text-[15px]">
        {me.isAdmin ? (
          <Link to="/admin" className="font-medium text-ink-2 underline underline-offset-4">
            {s.admin.title}
          </Link>
        ) : null}
        <Link to="/privacy" className="font-medium text-ink-2 underline underline-offset-4">
          {s.legal.privacy}
        </Link>
        <Link to="/terms" className="font-medium text-ink-2 underline underline-offset-4">
          {s.legal.terms}
        </Link>
      </p>
    </Page>
  );
}

const digitsOnly = (v: string) => v.replace(/\D/g, "").slice(0, 6);

/** Alert PIN + duress PIN, and ending an alert that kept running silently. */
function PinSection({ me }: { me: Me }) {
  const i = useI18n();
  const { s } = i;
  const qc = useQueryClient();
  const [form, setForm] = useState({ safePin: "", duressPin: "", password: "" });
  const turnOn = useMutation({
    mutationFn: () => put<{ me: Me }>("/me/pin", form),
    onSuccess: (d) => {
      setForm({ safePin: "", duressPin: "", password: "" });
      qc.setQueryData(keys.me, d.me);
    },
  });
  const [offPw, setOffPw] = useState("");
  const turnOff = useMutation({
    mutationFn: () => del<{ me: Me }>("/me/pin", { password: offPw }),
    onSuccess: (d) => {
      setOffPw("");
      qc.setQueryData(keys.me, d.me);
    },
  });
  const [silentSecret, setSilentSecret] = useState("");
  const endSilent = useMutation({
    mutationFn: () => post<{ ok: true }>("/alerts/silent/end", me.pinSet ? { pin: silentSecret } : { password: silentSecret }),
    onSuccess: () => {
      setSilentSecret("");
      void qc.invalidateQueries({ queryKey: keys.alerts });
    },
  });

  return (
    <Section title={s.settings.pinTitle}>
      <p className="text-[15px] text-ink-2">{s.settings.pinIntro}</p>
      {me.pinSet ? (
        <>
          <div className="mt-4">
            <Notice tone="ok">{s.settings.pinIsOn}</Notice>
          </div>
          <form
            className="mt-4 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              turnOff.mutate();
            }}
          >
            <Field
              label={s.settings.confirmPassword}
              type="password"
              autoComplete="current-password"
              value={offPw}
              onChange={(e) => setOffPw(e.target.value)}
              className="flex-1"
            />
            <Button type="submit" tone="outline" busy={turnOff.isPending} disabled={!offPw}>
              {s.settings.pinOff}
            </Button>
          </form>
          {turnOff.error ? (
            <div className="mt-3">
              <Notice tone="error">{i.errorText(turnOff.error)}</Notice>
            </div>
          ) : null}
        </>
      ) : (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            turnOn.mutate();
          }}
        >
          <p className="text-[15px] text-ink-2">{s.settings.duressIntro}</p>
          <Field
            label={s.settings.safePin}
            hint={s.settings.pinHint}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={form.safePin}
            onChange={(e) => setForm({ ...form, safePin: digitsOnly(e.target.value) })}
            error={fieldError(i, turnOn.error, "safePin")}
          />
          <Field
            label={s.settings.duressPin}
            hint={s.settings.pinHint}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={form.duressPin}
            onChange={(e) => setForm({ ...form, duressPin: digitsOnly(e.target.value) })}
            error={fieldError(i, turnOn.error, "duressPin")}
          />
          <Field
            label={s.settings.confirmPassword}
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          {turnOn.error instanceof ApiError && !Object.keys(turnOn.error.fields).length ? (
            <Notice tone="error">{i.errorText(turnOn.error)}</Notice>
          ) : null}
          <Button type="submit" tone="ink" busy={turnOn.isPending} disabled={!form.safePin || !form.duressPin || !form.password}>
            {s.settings.pinOn}
          </Button>
        </form>
      )}

      <details className="mt-5 rounded-[var(--radius-soft)] border border-line bg-paper px-4 py-3">
        <summary className="cursor-pointer text-[15px] font-medium">{s.settings.silentEnd}</summary>
        <p className="mt-2 text-[15px] text-ink-2">{s.settings.silentEndBody}</p>
        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            endSilent.mutate();
          }}
        >
          <Field
            label={me.pinSet ? s.settings.safePin : s.auth.password}
            type="password"
            inputMode={me.pinSet ? "numeric" : "text"}
            autoComplete="off"
            value={silentSecret}
            onChange={(e) => setSilentSecret(me.pinSet ? digitsOnly(e.target.value) : e.target.value)}
            className="flex-1"
          />
          <Button type="submit" tone="outline" busy={endSilent.isPending} disabled={!silentSecret}>
            {s.settings.silentEnd}
          </Button>
        </form>
        {endSilent.data ? (
          <div className="mt-3">
            <Notice tone="ok">{s.settings.silentDone}</Notice>
          </div>
        ) : null}
        {endSilent.error ? (
          <div className="mt-3">
            <Notice tone="error">{i.errorText(endSilent.error)}</Notice>
          </div>
        ) : null}
      </details>
    </Section>
  );
}

/** Confirm the number with an SMS code (only when the server can send SMS). */
function VerifyPhone({ me }: { me: Me }) {
  const i = useI18n();
  const { s } = i;
  const qc = useQueryClient();
  const smsEnabled = usePublicConfig().data?.smsEnabled ?? false;
  const [code, setCode] = useState("");
  const send = useMutation({ mutationFn: () => post<{ sent: boolean }>("/me/verify/request") });
  const confirm = useMutation({
    mutationFn: () => post<{ me: Me }>("/me/verify/confirm", { code }),
    onSuccess: (d) => qc.setQueryData(keys.me, d.me),
  });
  if (me.phoneVerified) {
    return (
      <div className="mt-4">
        <Notice tone="ok">{s.settings.phoneVerified}</Notice>
      </div>
    );
  }
  if (!smsEnabled) return null;
  return (
    <div className="mt-4 rounded-[var(--radius-soft)] border border-line bg-paper px-4 py-4">
      <p className="text-[15px] text-ink-2">{s.settings.phoneNotVerified}</p>
      {send.isSuccess ? (
        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            confirm.mutate();
          }}
        >
          <Field
            label={s.auth.code}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            error={fieldError(i, confirm.error, "code")}
            className="flex-1"
          />
          <Button type="submit" tone="ink" busy={confirm.isPending} disabled={code.length !== 6}>
            {s.settings.verifyConfirm}
          </Button>
        </form>
      ) : (
        <div className="mt-3">
          <Button tone="outline" busy={send.isPending} onClick={() => send.mutate()}>
            {s.settings.verifySend}
          </Button>
        </div>
      )}
      {send.error ? (
        <div className="mt-3">
          <Notice tone="error">{i.errorText(send.error)}</Notice>
        </div>
      ) : null}
    </div>
  );
}

/** Shake to send SOS: about this phone (its motion sensor), so it is kept on the phone. */
function ShakeSection() {
  const { s } = useI18n();
  const on = useShakeSos();
  const [denied, setDenied] = useState(false);
  if (!motionSupported()) return null;
  return (
    <Section title={s.shake.title}>
      <p className="text-[15px] text-ink-2">{s.shake.body}</p>
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-[15px] font-medium">{s.shake.label}</p>
        {on ? (
          <span className="flex items-center gap-3">
            <span className="font-semibold text-leaf-ink">{s.settings.on}</span>
            <Button size="sm" tone="outline" onClick={() => setShakeSos(false)}>
              {s.settings.turnOff}
            </Button>
          </span>
        ) : (
          <Button
            size="sm"
            tone="outline"
            onClick={async () => {
              const ok = await askMotionPermission();
              setDenied(!ok);
              if (ok) setShakeSos(true);
            }}
          >
            {s.settings.turnOn}
          </Button>
        )}
      </div>
      {denied ? (
        <div className="mt-3">
          <Notice tone="warn">{s.shake.denied}</Notice>
        </div>
      ) : null}
      <p className="mt-3 text-[13.5px] text-muted">{on ? s.shake.tryIt : s.shake.note}</p>
    </Section>
  );
}

/** Quick exit button: a choice about this phone, so it is kept on the phone, not in the account. */
function QuickExitSection() {
  const { s } = useI18n();
  const on = useQuickExit();
  return (
    <Section title={s.quickExit.title}>
      <p className="text-[15px] text-ink-2">{s.quickExit.body}</p>
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-[15px] font-medium">{s.quickExit.label}</p>
        {on ? (
          <span className="flex items-center gap-3">
            <span className="font-semibold text-leaf-ink">{s.settings.on}</span>
            <Button size="sm" tone="outline" onClick={() => setQuickExit(false)}>
              {s.settings.turnOff}
            </Button>
          </span>
        ) : (
          <Button size="sm" tone="outline" onClick={() => setQuickExit(true)}>
            {s.settings.turnOn}
          </Button>
        )}
      </div>
      <p className="mt-3 text-[13.5px] text-muted">{s.quickExit.note}</p>
    </Section>
  );
}

/** Recovery code: forgot password without SMS. Shown once, right after it is made. */
function RecoverySection({ me }: { me: Me }) {
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const dateTime = useDateTime();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const make = useMutation({
    mutationFn: () => post<{ code: string; me: Me }>("/me/recovery", { password }),
    onSuccess: (d) => {
      setPassword("");
      setCode(d.code);
      qc.setQueryData(keys.me, d.me);
    },
  });
  return (
    <Section title={s.recovery.title}>
      <p className="text-[15px] text-ink-2">{s.recovery.body}</p>
      {code ? (
        <div className="mt-4 rounded-[var(--radius-soft)] border-2 border-brand px-4 py-4 text-center">
          <p className="text-[14px] font-medium text-muted">{s.recovery.yourCode}</p>
          <p className="mt-1 select-all whitespace-nowrap font-mono text-[20px] font-bold tracking-[0.04em]" aria-live="polite">
            {code}
          </p>
          <p className="mt-2 text-[14px] text-thread-deep">{s.recovery.writeDown}</p>
          <div className="mt-3 flex justify-center gap-2">
            <Button
              size="sm"
              tone="outline"
              onClick={() =>
                void navigator.clipboard?.writeText(code).then(
                  () => setCopied(true),
                  () => {},
                )
              }
            >
              {copied ? s.recovery.copied : s.recovery.copy}
            </Button>
            <Button size="sm" onClick={() => (setCode(null), setCopied(false))}>
              {s.recovery.done}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            make.mutate();
          }}
        >
          <p className={`text-[15px] font-medium ${me.recoveryCreatedAt ? "text-leaf-ink" : ""}`}>
            {me.recoveryCreatedAt ? f(s.recovery.made, { date: dateTime(me.recoveryCreatedAt) }) : s.recovery.none}
          </p>
          <Field
            label={s.settings.confirmPassword}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fieldError(i, make.error, "password")}
          />
          <Button type="submit" tone="outline" busy={make.isPending} disabled={!password}>
            {me.recoveryCreatedAt ? s.recovery.remake : s.recovery.make}
          </Button>
          {me.recoveryCreatedAt ? <p className="text-[13.5px] text-muted">{s.recovery.remakeNote}</p> : null}
        </form>
      )}
    </Section>
  );
}

/** Download everything SafeMate keeps about her, as one file (needs the password). */
function MyDataSection() {
  const i = useI18n();
  const { s } = i;
  const [password, setPassword] = useState("");
  const dl = useMutation({
    mutationFn: () => post<unknown>("/me/export", { password }),
    onSuccess: (data) => {
      setPassword("");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `safemate-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  });
  return (
    <Section title={s.myData.title}>
      <p className="text-[15px] text-ink-2">{s.myData.body}</p>
      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          dl.mutate();
        }}
      >
        <Field
          label={s.settings.confirmPassword}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError(i, dl.error, "password")}
        />
        <Button type="submit" tone="outline" busy={dl.isPending} disabled={!password}>
          {s.myData.download}
        </Button>
        {dl.isSuccess ? <Notice tone="ok">{s.myData.done}</Notice> : null}
      </form>
    </Section>
  );
}
