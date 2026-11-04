import type { InviteView } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { Button, LanguageSwitch, Notice, Spinner } from "../components/ui";
import { get, post } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { currentPushEndpoint, pushSupport, subscribeToPush } from "../lib/push";

/** A trusted contact opens this once to agree and turn on alerts in their browser. */
export function Invite() {
  const { token = "" } = useParams();
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const key = ["invite", token];
  const [problem, setProblem] = useState<"blocked" | "unsupported" | "notConfigured" | null>(
    pushSupport() === "unsupported" ? "unsupported" : null,
  );

  const q = useQuery({
    queryKey: key,
    queryFn: () => get<{ invite: InviteView; pushPublicKey: string | null }>(`/invite/${token}`),
  });

  const enable = useMutation({
    mutationFn: async () => {
      const key = q.data?.pushPublicKey;
      if (!key) {
        setProblem("notConfigured");
        await post(`/invite/${token}/accept`);
        return null;
      }
      const sub = await subscribeToPush(key);
      if (!sub) {
        setProblem("blocked");
        return null;
      }
      setProblem(null);
      return post<{ invite: InviteView }>(`/invite/${token}/push`, sub);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });

  const disable = useMutation({
    mutationFn: async () => post(`/invite/${token}/push/remove`, { endpoint: await currentPushEndpoint() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });

  return (
    <div className="safe-top mx-auto flex min-h-dvh max-w-[30rem] flex-col px-6 pb-10 pt-6">
      <div className="mb-10 flex justify-end">
        <LanguageSwitch />
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : q.error || !q.data ? (
        <Notice tone="error">{i.errorText(q.error)}</Notice>
      ) : (
        <>
          <div className="mb-8 flex items-center" aria-hidden="true">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-thread text-lg font-bold text-white">
              {[...q.data.invite.ownerName][0]}
            </span>
            <span className="stitch-x flex-1 text-thread" />
            <span className="grid h-14 w-14 place-items-center rounded-full bg-ink text-lg font-bold text-white">
              {[...q.data.invite.contactName][0]}
            </span>
          </div>
          <h1 className="text-[28px] font-bold leading-tight">{f(s.invite.title, { owner: q.data.invite.ownerName })}</h1>
          <p className="mt-3 text-[17px] text-ink-2">{f(s.invite.body, { owner: q.data.invite.ownerName })}</p>

          <div className="mt-8 flex flex-col gap-3">
            {q.data.invite.pushEnabled ? (
              <>
                <Notice tone="ok">
                  <strong className="block">{s.invite.onTitle}</strong>
                  {s.invite.onBody}
                </Notice>
                <Button tone="quiet" onClick={() => disable.mutate()} busy={disable.isPending}>
                  {s.invite.turnOff}
                </Button>
              </>
            ) : (
              <Button size="lg" block onClick={() => enable.mutate()} busy={enable.isPending} disabled={problem === "unsupported"}>
                {s.invite.turnOn}
              </Button>
            )}
            {problem ? <Notice tone="warn">{s.invite[problem]}</Notice> : null}
            {enable.error ? <Notice tone="error">{i.errorText(enable.error)}</Notice> : null}
          </div>
        </>
      )}
    </div>
  );
}
