import { FEED_REJECT_REASONS } from "@safemate/shared/constants";
import type { AdminFeed as AdminFeedData, FeedRejectReason } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PostCard, feedKeys } from "../components/Feed";
import { Button, Notice, Page, Spinner } from "../components/ui";
import { get, post } from "../lib/api";
import { useI18n } from "../lib/i18n";

/** The admin reads each post before anyone else sees it, and settles what reports have hidden. */
export function AdminFeed() {
  const { s, f, errorText } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: feedKeys.admin, queryFn: async () => (await get<{ feed: AdminFeedData }>("/admin/feed")).feed });
  const [rejecting, setRejecting] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (url: string) => post(url),
    onSuccess: () => {
      setRejecting(null);
      void qc.invalidateQueries({ queryKey: feedKeys.all });
    },
  });
  const reject = useMutation({
    mutationFn: (v: { id: string; reason: FeedRejectReason }) => post(`/admin/feed/posts/${v.id}/reject`, { reason: v.reason }),
    onSuccess: () => {
      setRejecting(null);
      void qc.invalidateQueries({ queryKey: feedKeys.all });
    },
  });

  if (q.isPending)
    return (
      <Page title={s.feedAdmin.title} back>
        <Spinner />
      </Page>
    );
  if (q.error || !q.data)
    return (
      <Page title={s.feedAdmin.title} back>
        <Notice tone="error">{errorText(q.error)}</Notice>
      </Page>
    );
  const d = q.data;
  const error = act.error ?? reject.error;

  return (
    <Page title={s.feedAdmin.title} back>
      <p className="-mt-1 mb-4 text-[14.5px] text-muted">{s.feedAdmin.note}</p>
      {error ? (
        <div className="mb-3">
          <Notice tone="error">{errorText(error)}</Notice>
        </div>
      ) : null}

      <h2 className="mb-2 text-[18px] font-semibold">{f(s.feedAdmin.pending, { n: d.pending.length })}</h2>
      {d.pending.length === 0 ? <p className="mb-6 text-[15px] text-muted">{s.feedAdmin.none}</p> : null}
      <ul className="mb-6 flex flex-col gap-4">
        {d.pending.map((p) => (
          <li key={p.id}>
            <PostCard post={p} full actions={false} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button
                tone="leaf"
                busy={act.isPending && act.variables?.includes(p.id)}
                onClick={() => act.mutate(`/admin/feed/posts/${p.id}/approve`)}
              >
                {s.feedAdmin.approve}
              </Button>
              <Button tone="outline" onClick={() => setRejecting(rejecting === p.id ? null : p.id)} aria-expanded={rejecting === p.id}>
                {s.feedAdmin.reject}
              </Button>
            </div>
            {rejecting === p.id ? (
              <div className="mt-2">
                <p className="mb-2 text-[14px] font-medium text-ink-2">{s.feedAdmin.why}</p>
                <div className="flex flex-wrap gap-2">
                  {FEED_REJECT_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={reject.isPending}
                      onClick={() => reject.mutate({ id: p.id, reason: r })}
                      className="h-10 rounded-full border border-thread/40 bg-thread-wash px-4 text-[14px] font-semibold text-thread-deep"
                    >
                      {s.feed.rejectReasons[r]}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      {d.hiddenPosts.length || d.hiddenComments.length ? (
        <h2 className="mb-2 text-[18px] font-semibold">{s.feedAdmin.hidden}</h2>
      ) : null}
      <ul className="flex flex-col gap-4">
        {d.hiddenPosts.map((p) => (
          <li key={p.id}>
            <p className="mb-1 text-[14px] text-muted">{f(s.feedAdmin.reports, { n: p.reports })}</p>
            <PostCard post={p} full actions={false} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button tone="leaf" onClick={() => act.mutate(`/admin/feed/posts/${p.id}/restore`)}>
                {s.feedAdmin.restore}
              </Button>
              <Button tone="outline" onClick={() => act.mutate(`/admin/feed/posts/${p.id}/remove`)}>
                {s.feedAdmin.remove}
              </Button>
            </div>
          </li>
        ))}
        {d.hiddenComments.map((c) => (
          <li key={c.id} className="surface px-4 py-3">
            <p className="text-[13.5px] text-muted">
              {s.feedAdmin.comment} · {f(s.feedAdmin.reports, { n: c.reports })}
            </p>
            <p className="mt-1 whitespace-pre-line text-[15.5px] text-ink-2">{c.body}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button tone="leaf" onClick={() => act.mutate(`/admin/feed/comments/${c.id}/restore`)}>
                {s.feedAdmin.restore}
              </Button>
              <Button tone="outline" onClick={() => act.mutate(`/admin/feed/comments/${c.id}/remove`)}>
                {s.feedAdmin.remove}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Page>
  );
}
