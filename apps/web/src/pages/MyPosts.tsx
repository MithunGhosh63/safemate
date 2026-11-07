import type { FeedPost } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { PostCard, feedKeys } from "../components/Feed";
import { Button, Notice, Page, Sheet, Spinner } from "../components/ui";
import { get, post } from "../lib/api";
import { useI18n } from "../lib/i18n";

const BADGE = {
  pending: "bg-turmeric-wash text-turmeric",
  published: "bg-leaf-wash text-leaf-ink",
  rejected: "bg-thread-wash text-thread-deep",
  hidden: "bg-card-2 text-ink-2",
} as const;

/** Her own posts, with where each one stands. Only she sees this page. */
export function MyPosts() {
  const { s, f, errorText } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: feedKeys.mine, queryFn: async () => (await get<{ posts: FeedPost[] }>("/feed/mine")).posts });
  const [deleting, setDeleting] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => post(`/feed/posts/${id}/delete`),
    onSuccess: () => {
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: feedKeys.all });
    },
  });

  return (
    <Page title={s.feed.mineTitle} back>
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <Notice tone="error">{errorText(q.error)}</Notice>
      ) : q.data.length === 0 ? (
        <p className="text-[15.5px] text-muted">{s.feed.mineEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {q.data.map((p) => (
            <li key={p.id}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className={`rounded-full px-3 py-1 text-[13.5px] font-semibold ${BADGE[p.status]}`}>
                  {s.feed.status[p.status]}
                </span>
                <button
                  type="button"
                  onClick={() => setDeleting(p.id)}
                  className="text-[14.5px] text-muted underline underline-offset-4"
                >
                  {s.feed.delete}
                </button>
              </div>
              {p.status === "rejected" && p.rejectReason ? (
                <div className="mb-2">
                  <Notice tone="warn">{f(s.feed.rejectedWhy, { reason: s.feed.rejectReasons[p.rejectReason] })}</Notice>
                </div>
              ) : null}
              <PostCard post={p} actions={false} />
              {p.status === "published" ? (
                <Link
                  to={`/feed/${p.id}`}
                  className="mt-2 inline-block text-[14.5px] font-semibold text-brand-deep underline underline-offset-4"
                >
                  {p.comments === 0
                    ? s.feed.noComments
                    : p.comments === 1
                      ? s.feed.commentsOne
                      : f(s.feed.comments, { n: p.comments })}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Sheet open={deleting !== null} onClose={() => setDeleting(null)} title={s.feed.deleteTitle}>
        <p className="text-[15.5px] text-ink-2">{s.feed.deleteBody}</p>
        {remove.error ? (
          <div className="mt-3">
            <Notice tone="error">{errorText(remove.error)}</Notice>
          </div>
        ) : null}
        <Button
          tone="thread"
          size="lg"
          block
          className="mt-4"
          busy={remove.isPending}
          onClick={() => deleting && remove.mutate(deleting)}
        >
          {s.feed.delete}
        </Button>
      </Sheet>
    </Page>
  );
}
