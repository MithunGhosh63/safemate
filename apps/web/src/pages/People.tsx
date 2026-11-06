import { RELATIONS } from "@safemate/shared/constants";
import type { Contact } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { CopyIcon, DownIcon, MessageIcon, PlusIcon, ShareIcon, UpIcon } from "../components/Icons";
import { Button, Field, Initials, Notice, Page, SelectField, Sheet, Spinner } from "../components/ui";
import { del, get, patch, post, put } from "../lib/api";
import { copyText } from "../lib/hooks";
import { fieldError, useI18n } from "../lib/i18n";
import { keys, useContacts, useMe, usePublicConfig } from "../lib/queries";
import { formatBdPhone } from "@safemate/shared/phone";

export function People() {
  const { s, f } = useI18n();
  const me = useMe().data!;
  const q = useContacts();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [editing, setEditing] = useState<Contact | "new" | null>(params.get("welcome") ? "new" : null);
  const [inviting, setInviting] = useState<Contact | null>(null);

  const setList = (contacts: Contact[]) => qc.setQueryData(keys.contacts, contacts);
  const reorder = useMutation({
    mutationFn: (ids: string[]) => put<{ contacts: Contact[] }>("/contacts/order", { ids }),
    onSuccess: (d) => setList(d.contacts),
  });

  const list = q.data ?? [];
  const move = (idx: number, dir: -1 | 1) => {
    const ids = list.map((c) => c.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j]!, ids[idx]!];
    reorder.mutate(ids);
  };
  const first = me.settings.initialNotifyCount;

  return (
    <Page
      title={s.people.title}
      action={
        list.length ? (
          <Button size="sm" tone="light" onClick={() => setEditing("new")} aria-label={s.people.add}>
            <PlusIcon size={18} />
            {s.people.add}
          </Button>
        ) : null
      }
    >
      {q.isLoading ? (
        <Spinner />
      ) : list.length === 0 ? (
        <div className="flex flex-col items-start gap-4">
          <p className="text-[17px] text-ink-2">{s.people.empty}</p>
          <Button onClick={() => setEditing("new")}>
            <PlusIcon size={18} />
            {s.people.add}
          </Button>
        </div>
      ) : (
        <>
          <p className="mb-4 text-[15px] text-muted">{f(s.people.intro, { n: first })}</p>
          <ol className="surface flex flex-col px-4 py-2">
            {list.map((c, idx) => (
              <li key={c.id} className="relative">
                {idx < list.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={`stitch-y absolute left-[21px] top-[58px] h-[calc(100%-36px)] ${idx + 1 < first ? "text-thread" : "text-ink/25"}`}
                  />
                ) : null}
                <div className="flex items-center gap-3 py-3">
                  <Initials name={c.name} className={idx < first ? "" : "bg-ink/55"} />
                  <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(c)}>
                    <p className="truncate text-[17px] font-semibold">{c.name}</p>
                    <p className="text-sm text-muted">
                      {s.people.relations[c.relation as keyof typeof s.people.relations] ?? c.relation}, {formatBdPhone(c.phone)}
                    </p>
                    <p className={`text-sm ${c.pushEnabled ? "text-leaf-ink" : "text-muted"}`}>
                      {c.pushEnabled ? s.people.notificationsOn : s.people.notificationsOff}
                    </p>
                    {c.phoneCheck === "wrong" ? (
                      <p className="text-sm font-semibold text-thread-deep">{s.people.numberWrong}</p>
                    ) : c.phoneCheck === "ok" ? (
                      <p className="text-sm text-leaf-ink">{s.people.numberOk}</p>
                    ) : null}
                  </button>
                  <div className="flex flex-col">
                    <button
                      className="grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-ink/5 disabled:opacity-25"
                      onClick={() => move(idx, -1)}
                      disabled={idx === 0 || reorder.isPending}
                      aria-label={f(s.people.moveUp, { name: c.name })}
                    >
                      <UpIcon size={18} />
                    </button>
                    <button
                      className="grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-ink/5 disabled:opacity-25"
                      onClick={() => move(idx, 1)}
                      disabled={idx === list.length - 1 || reorder.isPending}
                      aria-label={f(s.people.moveDown, { name: c.name })}
                    >
                      <DownIcon size={18} />
                    </button>
                  </div>
                </div>
                {!c.pushEnabled ? (
                  <button
                    onClick={() => setInviting(c)}
                    className="mb-2 ml-14 flex items-center gap-1.5 text-[15px] font-semibold text-ink underline underline-offset-4"
                  >
                    <ShareIcon size={17} />
                    {s.people.invite}
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        </>
      )}

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" || editing === null ? s.people.addTitle : f(s.people.editTitle, { name: editing.name })}
      >
        {editing !== null ? (
          <ContactForm
            contact={editing === "new" ? null : editing}
            onDone={(contacts, created) => {
              setList(contacts);
              setEditing(null);
              if (created) setInviting(created);
            }}
          />
        ) : null}
      </Sheet>

      <Sheet open={inviting !== null} onClose={() => setInviting(null)} title={s.people.invite}>
        {inviting ? <InvitePanel contact={inviting} ownerName={me.name} /> : null}
      </Sheet>
    </Page>
  );
}

export function ContactForm({ contact, onDone }: { contact: Contact | null; onDone: (c: Contact[], created?: Contact) => void }) {
  const i = useI18n();
  const { s, f } = i;
  const [form, setForm] = useState({
    name: contact?.name ?? "",
    phone: contact ? formatBdPhone(contact.phone) : "",
    relation: contact?.relation ?? "family",
  });
  const save = useMutation({
    mutationFn: () =>
      contact
        ? patch<{ contacts: Contact[] }>(`/contacts/${contact.id}`, form)
        : post<{ contacts: Contact[]; contact: Contact }>("/contacts", form),
    onSuccess: (d) => onDone(d.contacts, "contact" in d ? (d.contact as Contact) : undefined),
  });
  const remove = useMutation({
    mutationFn: () => del<{ contacts: Contact[] }>(`/contacts/${contact!.id}`),
    onSuccess: (d) => onDone(d.contacts),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const err = save.error;
  const general = err && !Object.keys((err as { fields?: object }).fields ?? {}).length ? i.errorText(err) : null;
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field
        label={s.people.nameLabel}
        value={form.name}
        autoComplete="off"
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        error={fieldError(i, err, "name")}
      />
      <Field
        label={s.people.phoneLabel}
        type="tel"
        inputMode="tel"
        placeholder="01712-345678"
        value={form.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
        error={fieldError(i, err, "phone")}
      />
      <SelectField
        label={s.people.relationLabel}
        value={form.relation}
        onChange={(e) => setForm({ ...form, relation: e.target.value })}
      >
        {RELATIONS.map((r) => (
          <option key={r} value={r}>
            {s.people.relations[r]}
          </option>
        ))}
      </SelectField>
      {general ? <Notice tone="error">{general}</Notice> : null}
      <Button type="submit" size="lg" block busy={save.isPending}>
        {s.save}
      </Button>
      {contact ? (
        <Button
          type="button"
          tone="quiet"
          className="text-thread"
          busy={remove.isPending}
          onClick={() => {
            if (window.confirm(f(s.people.removeConfirm, { name: contact.name }))) remove.mutate();
          }}
        >
          {s.people.remove}
        </Button>
      ) : null}
    </form>
  );
}

export function InvitePanel({ contact, ownerName }: { contact: Contact; ownerName: string }) {
  const i = useI18n();
  const { s, f } = i;
  const smsEnabled = usePublicConfig().data?.smsEnabled ?? false;
  const serverSms = useMutation({ mutationFn: () => post<{ ok: true }>(`/contacts/${contact.id}/invite/sms`) });
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async (reset = false) => {
    setLoading(true);
    try {
      const r = reset
        ? await post<{ url: string }>(`/contacts/${contact.id}/invite/reset`)
        : await get<{ url: string }>(`/contacts/${contact.id}/invite`);
      setUrl(r.url);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact.id]);

  const message = url ? f(s.people.inviteMessage, { owner: ownerName, url }) : "";
  const smsHref = url ? `sms:${contact.phone}?body=${encodeURIComponent(message)}` : "#";

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[15px] text-ink-2">{f(s.people.inviteHelp, { name: contact.name })}</p>
      {url ? (
        <>
          <p className="break-all rounded-[var(--radius-soft)] border border-line bg-card px-4 py-3 text-[14px] text-ink-2">{url}</p>
          <a
            href={smsHref}
            className="flex h-12 items-center justify-center gap-2 rounded-[var(--radius-soft)] bg-brand text-base font-semibold text-white"
          >
            <MessageIcon size={20} />
            {s.people.sendSms}
          </a>
          {smsEnabled ? (
            serverSms.isSuccess ? (
              <Notice tone="ok">{s.people.sentFromServer}</Notice>
            ) : (
              <>
                <Button tone="outline" busy={serverSms.isPending} onClick={() => serverSms.mutate()}>
                  <MessageIcon size={18} />
                  {s.people.sendFromServer}
                </Button>
                {serverSms.error ? <Notice tone="error">{i.errorText(serverSms.error)}</Notice> : null}
              </>
            )
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Button
              tone="outline"
              onClick={async () => {
                setCopied(await copyText(message));
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              <CopyIcon size={18} />
              {copied ? s.copied : s.copy}
            </Button>
            <Button
              tone="outline"
              disabled={!("share" in navigator)}
              onClick={() => void navigator.share?.({ text: message }).catch(() => {})}
            >
              <ShareIcon size={18} />
              {s.share}
            </Button>
          </div>
          <button onClick={() => void load(true)} className="text-left text-sm text-muted underline underline-offset-4">
            {s.people.resetLink}
          </button>
        </>
      ) : (
        <Spinner />
      )}
    </div>
  );
}
