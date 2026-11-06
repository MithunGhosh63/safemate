import type { AlertDetail, Contact } from "@safemate/shared/types";
import { formatBdPhone } from "@safemate/shared/phone";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { CheckIcon, PlusIcon } from "../components/Icons";
import { Button, Notice, Sheet } from "../components/ui";
import { post } from "../lib/api";
import { readBattery } from "../lib/battery";
import { getQuickLocation } from "../lib/geo";
import { useI18n } from "../lib/i18n";
import { askLocation, enablePush, isIos, usePhoneState } from "../lib/phoneSetup";
import { keys, useContacts, useMe } from "../lib/queries";
import { ContactForm, InvitePanel } from "./People";

const STEPS = ["people", "invite", "push", "location", "test"] as const;
type Step = (typeof STEPS)[number];

/**
 * First-run setup, right after "Create account": one thing per screen, in the order that
 * makes an alert actually reach someone. Every step can be skipped; the Safety check on
 * Home shows whatever is still missing.
 */
export function Setup() {
  const i = useI18n();
  const { s, f } = i;
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useMe().data!;
  const contacts = useContacts().data ?? [];
  const phone = usePhoneState();
  const [step, setStep] = useState<Step>("people");
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState<Contact | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const n = STEPS.indexOf(step);
  const next = () => {
    setFailed(false);
    if (n < STEPS.length - 1) setStep(STEPS[n + 1]!);
    else nav("/", { replace: true });
  };

  const test = useMutation({
    mutationFn: async () => {
      const [{ location }, battery] = await Promise.all([getQuickLocation(3500), readBattery()]);
      return post<{ alert: AlertDetail }>("/alerts", { source: "app_test", location, battery });
    },
    onSuccess: (d) => {
      qc.setQueryData(keys.active, d.alert);
      void qc.invalidateQueries({ queryKey: keys.me });
      nav("/", { replace: true }); // the test alert screen shows who got it
    },
  });

  const pushOn = phone.push === "on" && me.pushEnabled;
  const reached = contacts.filter((c) => c.pushEnabled).length;

  let body: ReactNode;
  if (step === "people") {
    body = (
      <>
        <StepText title={s.setup.peopleTitle} text={s.setup.peopleBody} />
        {contacts.length ? (
          <ul className="mt-5 flex flex-col divide-y divide-line rounded-[var(--radius-soft)] border border-line bg-white">
            {contacts.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-leaf-wash text-leaf-ink" aria-hidden="true">
                  <CheckIcon size={14} />
                </span>
                <span className="flex-1 text-[16px] font-semibold">{c.name}</span>
                <span className="text-[14px] text-muted">{formatBdPhone(c.phone)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-4">
          <Button tone={contacts.length ? "outline" : "ink"} block onClick={() => setAdding(true)}>
            <PlusIcon size={18} />
            {s.people.add}
          </Button>
        </div>
        {contacts.length === 1 ? <p className="mt-3 text-[14px] text-muted">{s.setup.peopleOne}</p> : null}
      </>
    );
  } else if (step === "invite") {
    body = (
      <>
        <StepText title={s.setup.inviteTitle} text={s.setup.inviteBody} />
        <ul className="mt-5 flex flex-col divide-y divide-line rounded-[var(--radius-soft)] border border-line bg-white">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold">{c.name}</span>
                <span className={`block text-[14px] ${c.pushEnabled ? "text-leaf-ink" : "text-muted"}`}>
                  {c.pushEnabled ? s.setup.getsAlerts : s.setup.notYet}
                </span>
              </span>
              {c.pushEnabled ? null : (
                <Button size="sm" tone="outline" onClick={() => setInviting(c)}>
                  {s.people.invite}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {contacts.length && reached < contacts.length ? <p className="mt-3 text-[14px] text-muted">{s.setup.inviteLater}</p> : null}
      </>
    );
  } else if (step === "push") {
    body = (
      <>
        <StepText title={s.setup.pushTitle} text={s.setup.pushBody} />
        <div className="mt-5">
          {pushOn ? (
            <Notice tone="ok">{s.check.pushOk}</Notice>
          ) : phone.push === "blocked" ? (
            <Notice tone="warn">{s.check.pushBlocked}</Notice>
          ) : phone.push === "unsupported" ? (
            <Notice tone="warn">{isIos() ? s.check.pushIos : s.setup.pushUnsupported}</Notice>
          ) : (
            <Button
              block
              busy={busy}
              onClick={async () => {
                setBusy(true);
                setFailed(!(await enablePush()));
                setBusy(false);
                phone.recheck();
                void qc.invalidateQueries({ queryKey: keys.me });
              }}
            >
              {s.check.turnOn}
            </Button>
          )}
          {failed ? (
            <div className="mt-3">
              <Notice tone="warn">{s.check.pushBlocked}</Notice>
            </div>
          ) : null}
        </div>
      </>
    );
  } else if (step === "location") {
    body = (
      <>
        <StepText title={s.setup.locationTitle} text={s.setup.locationBody} />
        <div className="mt-5">
          {phone.geo === "granted" ? (
            <Notice tone="ok">{s.check.locationOk}</Notice>
          ) : phone.geo === "denied" ? (
            <Notice tone="warn">{s.check.locationBlocked}</Notice>
          ) : (
            <Button
              block
              busy={busy}
              onClick={async () => {
                setBusy(true);
                await askLocation();
                setBusy(false);
                phone.recheck();
              }}
            >
              {s.check.allow}
            </Button>
          )}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <StepText title={s.setup.testTitle} text={contacts.length ? s.setup.testBody : s.setup.testNoPeople} />
        <div className="mt-5 flex flex-col gap-3">
          {contacts.length ? (
            <Button block busy={test.isPending} onClick={() => test.mutate()}>
              {s.setup.sendTest}
            </Button>
          ) : null}
          {test.error ? <Notice tone="error">{i.errorText(test.error)}</Notice> : null}
          <p className="text-[14px] text-muted">{s.setup.pinLater}</p>
        </div>
      </>
    );
  }

  const isLast = n === STEPS.length - 1;
  return (
    <div className="safe-top mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-5 pb-8 pt-5">
      <header className="flex items-center justify-between">
        <span className="text-[15px] font-medium text-muted">{f(s.setup.stepOf, { n: n + 1, total: STEPS.length })}</span>
        <Link to="/" replace className="text-[15px] font-medium text-muted underline underline-offset-4">
          {s.setup.skipAll}
        </Link>
      </header>
      <div className="mt-3 flex gap-1" aria-hidden="true">
        {STEPS.map((x, k) => (
          <span key={x} className={`h-1.5 flex-1 rounded-full ${k <= n ? "bg-brand" : "bg-ink/10"}`} />
        ))}
      </div>

      <main className="mt-8 flex-1">{body}</main>

      <div className="mt-8 flex gap-3">
        {n > 0 ? (
          <Button tone="quiet" onClick={() => setStep(STEPS[n - 1]!)}>
            {s.back}
          </Button>
        ) : null}
        <Button tone={isLast ? "quiet" : "ink"} size="lg" className="flex-1" onClick={next}>
          {isLast ? s.setup.finish : stepDone(step) ? s.setup.next : s.setup.skip}
        </Button>
      </div>

      <Sheet open={adding} onClose={() => setAdding(false)} title={s.people.add}>
        {adding ? (
          <ContactForm
            contact={null}
            onDone={(list, created) => {
              qc.setQueryData(keys.contacts, list);
              setAdding(false);
              if (created) setInviting(created);
            }}
          />
        ) : null}
      </Sheet>
      <Sheet open={inviting !== null} onClose={() => setInviting(null)} title={s.people.invite}>
        {inviting ? <InvitePanel contact={inviting} ownerName={me.name} /> : null}
      </Sheet>
    </div>
  );

  function stepDone(x: Step): boolean {
    if (x === "people") return contacts.length > 0;
    if (x === "invite") return true; // they turn alerts on later, on their own phone
    if (x === "push") return pushOn;
    if (x === "location") return phone.geo === "granted";
    return false;
  }
}

function StepText({ title, text }: { title: string; text: string }) {
  return (
    <>
      <h1 className="text-[28px] font-bold leading-tight tracking-[-0.015em]">{title}</h1>
      <p className="mt-3 text-[17px] leading-relaxed text-ink-2">{text}</p>
    </>
  );
}
