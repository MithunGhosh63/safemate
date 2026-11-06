import { smsNameFor } from "@safemate/shared/text";
import type { Device, DeviceCredentials } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CopyIcon, DeviceIcon, PlusIcon } from "../components/Icons";
import { Button, Field, Notice, Page, Sheet, Spinner } from "../components/ui";
import { del, post } from "../lib/api";
import { copyText, useNow } from "../lib/hooks";
import { useI18n, useRelativeTime } from "../lib/i18n";
import { keys, useDevices, useMe } from "../lib/queries";

export function DevicePage() {
  const i = useI18n();
  const { s, f } = i;
  const q = useDevices();
  const me = useMe().data;
  const qc = useQueryClient();
  const rel = useRelativeTime();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [creds, setCreds] = useState<(DeviceCredentials & { apiBase: string }) | null>(null);
  const [name, setName] = useState("");

  const create = useMutation({
    mutationFn: () => post<DeviceCredentials & { apiBase: string }>("/devices", { name }),
    onSuccess: (d) => {
      setCreds(d);
      setAdding(false);
      setName("");
      void qc.invalidateQueries({ queryKey: keys.devices });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => del<{ devices: Device[] }>(`/devices/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.devices }),
  });

  const devices = q.data?.devices ?? [];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Page title={s.device.title}>
      <p className="mb-6 text-[17px] text-ink-2">{s.device.intro}</p>
      {me && !smsNameFor(me.name, me.smsName) ? (
        <div className="mb-6">
          <Notice tone="warn">
            {s.device.smsNameNeeded}{" "}
            <Link to="/settings" className="font-semibold underline underline-offset-4">
              {s.device.toSettings}
            </Link>
          </Notice>
        </div>
      ) : null}

      {q.isLoading ? (
        <Spinner />
      ) : devices.length === 0 ? (
        <p className="mb-5 text-[15px] text-muted">{s.device.empty}</p>
      ) : (
        <ul className="mb-5 flex flex-col gap-3">
          {devices.map((d) => (
            <li key={d.id} className="surface flex items-center gap-4 px-4 py-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-brand text-white">
                <DeviceIcon size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[17px] font-semibold">{d.name}</p>
                <p className="text-sm text-muted">
                  {d.lastSeenAt ? f(s.device.lastSeen, { time: rel(d.lastSeenAt, now) }) : s.device.never}
                  {d.batteryPct !== null ? `, ${f(s.device.battery, { pct: d.batteryPct })}` : ""}
                </p>
              </div>
              <button
                className="rounded-full px-3 py-1.5 text-sm font-medium text-thread hover:bg-thread-wash"
                onClick={() => {
                  if (window.confirm(f(s.device.removeConfirm, { name: d.name }))) remove.mutate(d.id);
                }}
              >
                {s.device.remove}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Button tone="outline" onClick={() => setAdding(true)}>
        <PlusIcon size={18} />
        {s.device.add}
      </Button>

      <Sheet open={adding} onClose={() => setAdding(false)} title={s.device.add}>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field
            label={s.device.nameLabel}
            placeholder={s.device.namePlaceholder}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
          {create.error ? <Notice tone="error">{i.errorText(create.error)}</Notice> : null}
          <Button type="submit" block size="lg" busy={create.isPending} disabled={!name.trim()}>
            {s.device.add}
          </Button>
        </form>
      </Sheet>

      <Sheet open={creds !== null} onClose={() => setCreds(null)} title={s.device.credsTitle}>
        {creds ? (
          <div className="flex flex-col gap-4">
            <Notice tone="warn">{s.device.credsWarning}</Notice>
            <Secret label={s.device.apiBase} value={creds.apiBase} />
            <Secret label={s.device.deviceId} value={creds.deviceId} />
            <Secret label={s.device.secret} value={creds.deviceSecret} />
            <Button block size="lg" onClick={() => setCreds(null)}>
              {s.device.done}
            </Button>
          </div>
        ) : null}
      </Sheet>
    </Page>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  const { s } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="mb-1 text-[15px] font-medium">{label}</p>
      <div className="flex items-stretch gap-2">
        <code className="min-w-0 flex-1 break-all rounded-[var(--radius-soft)] border border-line bg-card px-3 py-2.5 text-[14px]">
          {value}
        </code>
        <button
          className="grid w-12 shrink-0 place-items-center rounded-[var(--radius-soft)] border border-line bg-card text-ink hover:border-ink/40"
          aria-label={`${s.copy}: ${label}`}
          onClick={async () => {
            setCopied(await copyText(value));
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <span className="text-xs font-semibold text-leaf-ink">{s.copied}</span> : <CopyIcon size={18} />}
        </button>
      </div>
    </div>
  );
}
