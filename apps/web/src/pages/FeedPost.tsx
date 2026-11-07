import type { FeedComment, FeedPost as Post } from "@safemate/shared/types";
import { FEED_COMMENT_MAX } from "@safemate/shared/constants";
import { hasPhoneNumber } from "@safemate/shared/phone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { PostCard, feedKeys } from "../components/Feed";
import { Button, Field, Notice, Page, Sheet, Spinner } from "../components/ui";
import { get, post } from "../lib/api";
import { useNow } from "../lib/hooks";
import { useI18n, useRelativeTime } from "../lib/i18n";

/** One story with its comments. Comments appear at once; 3 reports hide one. */
export function FeedPost() {
  const { id = "" } = useParams();
  const { s, errorText } = useI18n();
  const qc = useQueryClient();
  const rel = useRelativeTime();
  const now = useNow(60_000);
  const q = useQuery({
    queryKey: feedKeys.post(id),
    queryFn: () => get<{ post: Post; comments: FeedComment[] }>(`/feed/posts/${id}`),
  });
  const [text, setText] = useState("");
  const [reporting, setReporting] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [reported, setReported] = useState<string[]>([]);

  const refresh = () => void qc.invalidateQueries({ queryKey: feedKeys.post(id) });
  const send = useMutation({
    mutationFn: () => post(`/feed/posts/${id}/comments`, { body: text }),
    onSuccess: () => {
      setText("");
      refresh();
    },
  });
  const report = useMutation({
    mutationFn: (commentId: string) => post("/feed/report", { commentId }),
    onSuccess: (_d, commentId) => {
      setReported((r) => [...r, commentId]);
      setReporting(null);
    },
  });
  const remove = useMutation({
    mutationFn: (commentId: string) => post(`/feed/comments/${commentId}/delete`),
    onSuccess: () => {
      setDeleting(null);
      refresh();
    },
  });

  if (q.isPending)
    return (
      <Page title={s.feed.title} back>
        <Spinner />
      </Page>
    );
  if (q.error || !q.data)
    return (
      <Page title={s.feed.title} back>
        <Notice tone="error">{errorText(q.error)}</Notice>
      </Page>
    );
  const number = hasPhoneNumber(text);

  return (
    <Page title={s.feed.title} back>
      <PostCard post={q.data.post} full />
      {q.data.post.status === "published" ? (
        <section className="mt-4" aria-label={s.feed.noComments}>
          <ul className="flex flex-col gap-2.5">
            {q.data.comments.map((c) => (
              <li key={c.id} className="rounded-2xl border border-line bg-card px-4 py-3">
                <p className="flex items-center gap-2 text-[13.5px] text-muted">
                  <span className="font-semibold text-ink-2">{c.own ? s.feed.you : s.feed.anonymous}</span>
                  {c.byAuthor ? (
                    <span className="rounded-full bg-brand-wash px-2 py-0.5 text-[12px] font-semibold text-brand-deep">
                      {s.feed.by}
                    </span>
                  ) : null}
                  <span>· {rel(c.at, now)}</span>
                  <span className="ml-auto">
                    {c.own ? (
                      <button type="button" className="underline underline-offset-4" onClick={() => setDeleting(c.id)}>
                        {s.feed.delete}
                      </button>
                    ) : reported.includes(c.id) ? (
                      s.feed.reported
                    ) : (
                      <button type="button" className="underline underline-offset-4" onClick={() => setReporting(c.id)}>
                        {s.feed.report}
                      </button>
                    )}
                  </span>
                </p>
                <p className="mt-1 whitespace-pre-line text-[15.5px] text-ink-2">{c.body}</p>
              </li>
            ))}
          </ul>
          <form
            className="mt-4 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim() && !number) send.mutate();
            }}
          >
            <Field
              label={s.feed.commentLabel}
              hint={s.feed.commentHint}
              error={number ? s.errors.feed_personal_info : undefined}
              maxLength={FEED_COMMENT_MAX}
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="flex-1"
            />
            <Button type="submit" busy={send.isPending} disabled={!text.trim() || number} className="mb-6">
              {s.feed.send}
            </Button>
          </form>
          {send.error ? <Notice tone="error">{errorText(send.error)}</Notice> : null}
        </section>
      ) : null}

      <Sheet open={reporting !== null} onClose={() => setReporting(null)} title={s.feed.reportTitle}>
        <p className="text-[15.5px] text-ink-2">{s.feed.reportBody}</p>
        <Button
          tone="thread"
          size="lg"
          block
          className="mt-4"
          busy={report.isPending}
          onClick={() => reporting && report.mutate(reporting)}
        >
          {s.feed.reportYes}
        </Button>
      </Sheet>
      <Sheet open={deleting !== null} onClose={() => setDeleting(null)} title={s.feed.deleteComment}>
        <Button tone="thread" size="lg" block busy={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
          {s.feed.delete}
        </Button>
      </Sheet>
    </Page>
  );
}
