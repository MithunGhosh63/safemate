import { FEED_BODY_MAX, FEED_BODY_MIN, FEED_CATEGORIES, FEED_REACTIONS, FEED_WHEN } from "@safemate/shared/constants";
import { hasPhoneNumber } from "@safemate/shared/phone";
import type { FeedCategory, FeedPost, FeedReaction, FeedWhen } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { post as postApi } from "../lib/api";
import { useNow } from "../lib/hooks";
import { useI18n, useRelativeTime } from "../lib/i18n";
import { shrinkPhoto, uploadFeedPhoto } from "../lib/photo";
import { CameraIcon, MessageIcon, ShieldIcon } from "./Icons";
import { Button, Field, Notice, Sheet, buttonClasses } from "./ui";

export const feedKeys = {
  all: ["feed"] as const,
  list: (c: FeedCategory | "all") => ["feed", "list", c] as const,
  post: (id: string) => ["feed", "post", id] as const,
  mine: ["feed", "mine"] as const,
  admin: ["feed", "admin"] as const,
};

const TAG: Record<FeedCategory, string> = {
  street: "bg-turmeric-wash text-turmeric",
  transport: "bg-brand-wash text-brand-deep",
  online: "bg-info-wash text-info-ink",
  work: "bg-leaf-wash text-leaf-ink",
  other: "bg-card-2 text-ink-2",
};
const EMOJI: Record<FeedReaction, string> = { support: "🤝", metoo: "🫂", brave: "💪" };

/** Anonymous author line: the shield, "Anonymous" (or "Your post"), the area and when. */
export function PostHead({ post }: { post: FeedPost }) {
  const { s } = useI18n();
  return (
    <div className="flex items-center gap-2.5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-wash text-brand-deep" aria-hidden="true">
        <ShieldIcon size={19} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15.5px] font-semibold">{post.own ? s.feed.yours : s.feed.anonymous}</p>
        <p className="truncate text-[13.5px] text-muted">{[post.area, s.feed.when[post.happened]].filter(Boolean).join(" · ")}</p>
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold ${TAG[post.category]}`}>
        {s.feed.categories[post.category]}
      </span>
    </div>
  );
}

/** A post on the feed or on its own page: text, photo, reactions, comments, report. */
export function PostCard({ post: initial, full = false, actions = true }: { post: FeedPost; full?: boolean; actions?: boolean }) {
  const { s, f, errorText } = useI18n();
  const rel = useRelativeTime();
  const now = useNow(60_000);
  const [post, setPost] = useState(initial);
  useEffect(() => setPost(initial), [initial]);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);

  const react = useMutation({
    mutationFn: async (v: { kind: FeedReaction; on: boolean }) =>
      (await postApi<{ post: FeedPost }>(`/feed/posts/${post.id}/react`, v)).post,
    onMutate: (v) =>
      setPost((p) => ({
        ...p,
        mine: v.on ? [...p.mine, v.kind] : p.mine.filter((k) => k !== v.kind),
        reactions: { ...p.reactions, [v.kind]: Math.max(0, p.reactions[v.kind] + (v.on ? 1 : -1)) },
      })),
    onSuccess: (p) => setPost(p),
    onError: () => setPost(initial),
  });
  const report = useMutation({
    mutationFn: () => postApi("/feed/report", { postId: post.id }),
    onSuccess: () => {
      setReporting(false);
      setReported(true);
    },
  });

  const long = !full && post.body.length > 320;
  const published = post.status === "published";
  return (
    <article className="surface px-4 py-4" aria-label={s.feed.anonymous}>
      <PostHead post={post} />
      <p className={`mt-3 whitespace-pre-line text-[15.5px] leading-relaxed text-ink-2 ${long ? "line-clamp-6" : ""}`}>{post.body}</p>
      {long ? (
        <Link
          to={`/feed/${post.id}`}
          className="mt-1 inline-block text-[14.5px] font-semibold text-brand-deep underline underline-offset-4"
        >
          {s.feed.readMore}
        </Link>
      ) : null}
      {post.photo ? (
        <img
          src={`/api/feed/posts/${post.id}/photo`}
          alt={s.feed.photo}
          loading="lazy"
          className="mt-3 max-h-80 w-full rounded-2xl border border-line object-cover"
        />
      ) : null}

      {published && actions ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={s.feed.title}>
            {FEED_REACTIONS.map((k) => {
              const on = post.mine.includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  disabled={react.isPending}
                  onClick={() => react.mutate({ kind: k, on: !on })}
                  className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold ${on ? "bg-brand text-white" : "bg-brand-tint text-brand-deep"}`}
                >
                  <span aria-hidden="true">{EMOJI[k]}</span>
                  {s.feed.reactions[k]}
                  {post.reactions[k] ? <span className="tabular-nums">{post.reactions[k]}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-[14px] text-muted">
            {full ? (
              <span>{rel(post.at, now)}</span>
            ) : (
              <Link to={`/feed/${post.id}`} className="flex items-center gap-1.5 font-semibold text-ink-2">
                <MessageIcon size={17} />
                {post.comments === 0
                  ? s.feed.noComments
                  : post.comments === 1
                    ? s.feed.commentsOne
                    : f(s.feed.comments, { n: post.comments })}
                <span className="font-normal text-muted">· {rel(post.at, now)}</span>
              </Link>
            )}
            {post.own ? null : reported ? (
              <span>{s.feed.reported}</span>
            ) : (
              <button type="button" onClick={() => setReporting(true)} className="underline underline-offset-4">
                {s.feed.report}
              </button>
            )}
          </div>
        </>
      ) : null}

      <Sheet open={reporting} onClose={() => setReporting(false)} title={s.feed.reportTitle}>
        <p className="text-[15.5px] text-ink-2">{s.feed.reportBody}</p>
        {report.error ? (
          <div className="mt-3">
            <Notice tone="error">{errorText(report.error)}</Notice>
          </div>
        ) : null}
        <Button tone="thread" size="lg" block className="mt-4" busy={report.isPending} onClick={() => report.mutate()}>
          {s.feed.reportYes}
        </Button>
      </Sheet>
    </article>
  );
}

/** "Write your story": anonymous, reviewed by the team before anyone else sees it. */
export function ComposeSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s, errorText } = useI18n();
  const qc = useQueryClient();
  const areaId = useId();
  const file = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<FeedCategory | null>(null);
  const [body, setBody] = useState("");
  const [area, setArea] = useState("");
  const [happened, setHappened] = useState<FeedWhen>("week");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!photo) return setPhotoUrl(null);
    const u = URL.createObjectURL(photo);
    setPhotoUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  useEffect(() => {
    if (!open) return;
    setSent(false);
  }, [open]);

  const send = useMutation({
    mutationFn: async () => {
      const p = (await postApi<{ post: FeedPost }>("/feed/posts", { category, body, area: area.trim() || undefined, happened })).post;
      if (photo) await uploadFeedPhoto(p.id, photo).catch(() => {}); // the story is sent either way
      return p;
    },
    onSuccess: () => {
      setSent(true);
      setCategory(null);
      setBody("");
      setArea("");
      setHappened("week");
      setPhoto(null);
      void qc.invalidateQueries({ queryKey: feedKeys.mine });
    },
  });

  const number = hasPhoneNumber(body) || hasPhoneNumber(area);
  const ready = category !== null && body.trim().length >= FEED_BODY_MIN && !number;
  const chip = (on: boolean) =>
    `flex h-10 items-center rounded-full border px-4 text-[15px] font-medium ${on ? "border-brand bg-brand text-white" : "border-line bg-card text-ink-2"}`;

  return (
    <Sheet open={open} onClose={onClose} title={sent ? s.feed.sentTitle : s.feed.composeTitle}>
      {sent ? (
        <div className="flex flex-col gap-3">
          <Notice tone="ok">{s.feed.sentBody}</Notice>
          <Link to="/feed/mine" className={buttonClasses("outline", "md", true)} onClick={onClose}>
            {s.feed.seeMine}
          </Link>
          <Button tone="soft" block onClick={onClose}>
            {s.ride.close}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) send.mutate();
          }}
        >
          <div className="flex gap-2.5 rounded-2xl bg-brand-tint px-4 py-3 text-[14.5px] text-ink-2">
            <span className="mt-0.5 text-brand-deep" aria-hidden="true">
              <ShieldIcon size={18} />
            </span>
            {s.feed.composeNote}
          </div>
          <fieldset>
            <legend className="mb-2 text-[15px] font-medium text-ink">{s.feed.where}</legend>
            <div className="flex flex-wrap gap-2">
              {FEED_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={chip(category === c)}
                >
                  {s.feed.categories[c]}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${areaId}-what`} className="text-[15px] font-medium text-ink">
              {s.feed.what}
            </label>
            <textarea
              id={`${areaId}-what`}
              value={body}
              maxLength={FEED_BODY_MAX}
              rows={5}
              onChange={(e) => setBody(e.target.value)}
              aria-invalid={number}
              className={`rounded-[var(--radius-soft)] border bg-card px-4 py-3 text-base leading-relaxed text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15 ${number ? "border-thread" : "border-line"}`}
            />
            <p className={`text-sm ${number ? "text-thread" : "text-muted"}`}>
              {number ? s.errors.feed_personal_info : s.feed.whatHint}
            </p>
          </div>
          <Field label={s.feed.area} maxLength={40} autoComplete="off" value={area} onChange={(e) => setArea(e.target.value)} />
          <fieldset>
            <legend className="mb-2 text-[15px] font-medium text-ink">{s.feed.whenLabel}</legend>
            <div className="flex flex-wrap gap-2">
              {FEED_WHEN.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={happened === w}
                  onClick={() => setHappened(w)}
                  className={chip(happened === w)}
                >
                  {s.feed.when[w]}
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <div className="flex items-center gap-3">
              {photoUrl ? (
                <img src={photoUrl} alt={s.feed.photo} className="h-14 w-20 shrink-0 rounded-xl border border-line object-cover" />
              ) : null}
              <button
                type="button"
                onClick={() => file.current?.click()}
                className="flex h-11 items-center gap-2 rounded-full border border-line bg-card px-4 text-[15px] font-medium text-ink"
              >
                <CameraIcon size={18} />
                {photo ? s.feed.photoChange : s.feed.photo}
              </button>
              {photo ? (
                <button
                  type="button"
                  onClick={() => setPhoto(null)}
                  className="h-11 text-[14.5px] text-muted underline underline-offset-4"
                >
                  {s.feed.photoRemove}
                </button>
              ) : null}
            </div>
            <p className={`mt-1.5 text-sm ${photoError ? "text-thread" : "text-muted"}`}>
              {photoError ? s.feed.photoFailed : s.feed.photoHint}
            </p>
            <input
              ref={file}
              type="file"
              accept="image/*"
              hidden
              aria-label={s.feed.photo}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try {
                  setPhoto(await shrinkPhoto(f, 1600, true));
                  setPhotoError(false);
                } catch {
                  setPhotoError(true);
                }
              }}
            />
          </div>
          {send.error ? <Notice tone="error">{errorText(send.error)}</Notice> : null}
          <Button type="submit" size="lg" block busy={send.isPending} disabled={!ready}>
            {s.feed.submit}
          </Button>
        </form>
      )}
    </Sheet>
  );
}
