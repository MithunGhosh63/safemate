import { FEED_CATEGORIES } from "@safemate/shared/constants";
import type { FeedCategory, FeedPage } from "@safemate/shared/types";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ComposeSheet, PostCard, feedKeys } from "../components/Feed";
import { PlusIcon } from "../components/Icons";
import { Button, Notice, Page, Spinner } from "../components/ui";
import { get } from "../lib/api";
import { useI18n } from "../lib/i18n";

/** Feed: anonymous stories, newest first, each reviewed by the team before it appears. */
export function Feed() {
  const { s, errorText } = useI18n();
  const [category, setCategory] = useState<FeedCategory | "all">("all");
  const [writing, setWriting] = useState(false);
  const q = useInfiniteQuery({
    queryKey: feedKeys.list(category),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (category !== "all") p.set("category", category);
      if (pageParam) p.set("before", pageParam);
      return get<FeedPage>(`/feed${p.size ? `?${p}` : ""}`);
    },
    getNextPageParam: (last) => last.next,
  });
  const posts = q.data?.pages.flatMap((p) => p.posts) ?? [];

  return (
    <Page title={s.feed.title}>
      <p className="-mt-1 mb-4 text-[15.5px] text-ink-2">{s.feed.subtitle}</p>
      <Button size="lg" block onClick={() => setWriting(true)}>
        <PlusIcon size={20} />
        {s.feed.write}
      </Button>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={s.feed.where}>
        {(["all", ...FEED_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={`h-10 rounded-full px-4 text-[14.5px] font-semibold ${
              category === c ? "bg-brand text-white" : "border border-line bg-card text-ink-2"
            }`}
          >
            {c === "all" ? s.feed.all : s.feed.categories[c]}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {q.isPending ? (
          <Spinner />
        ) : q.error ? (
          <Notice tone="error">{errorText(q.error)}</Notice>
        ) : posts.length === 0 ? (
          <p className="text-[15.5px] text-muted">{s.feed.empty}</p>
        ) : (
          posts.map((p) => <PostCard key={p.id} post={p} />)
        )}
        {q.hasNextPage ? (
          <Button tone="outline" block busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {s.feed.more}
          </Button>
        ) : null}
      </div>
      <ComposeSheet open={writing} onClose={() => setWriting(false)} />
    </Page>
  );
}
