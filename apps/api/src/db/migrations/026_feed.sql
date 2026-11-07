-- Feed: anonymous stories of harassment. A post waits for an admin (ADMIN_PHONES) before anyone
-- else sees it. Comments appear at once; 3 reports from different people hide a post or comment
-- until an admin looks. Nobody but the server knows who wrote what; text and photo are sealed.
CREATE TABLE feed_posts (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category      text        NOT NULL CHECK (category IN ('street','transport','online','work','other')),
  body          text        NOT NULL,                 -- sealed
  area          text,                                 -- sealed; an area, never an address
  happened      text        NOT NULL CHECK (happened IN ('today','week','earlier')),
  photo         bytea,                                -- sealed (AAD feed:<id>)
  photo_mime    text,
  status        text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected','hidden')),
  reject_reason text        CHECK (reject_reason IN ('personal_info','face','off_topic','other')),
  report_count  int         NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  reviewed_at   timestamptz,
  published_at  timestamptz
);
CREATE INDEX feed_posts_published ON feed_posts(published_at DESC, id DESC) WHERE status = 'published';
CREATE INDEX feed_posts_pending ON feed_posts(created_at) WHERE status IN ('pending','hidden');
CREATE INDEX feed_posts_author ON feed_posts(author_id, created_at DESC);

CREATE TABLE feed_reactions (
  post_id    uuid        NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text        NOT NULL CHECK (kind IN ('support','metoo','brave')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id, kind)
);

CREATE TABLE feed_comments (
  id           bigserial   PRIMARY KEY,
  post_id      uuid        NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
  author_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body         text        NOT NULL,                  -- sealed
  status       text        NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden')),
  report_count int         NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feed_comments_post ON feed_comments(post_id, id);
CREATE INDEX feed_comments_author ON feed_comments(author_id, created_at DESC);
CREATE INDEX feed_comments_hidden ON feed_comments(created_at) WHERE status = 'hidden';

CREATE TABLE feed_reports (
  id         bigserial   PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id    uuid        REFERENCES feed_posts(id) ON DELETE CASCADE,
  comment_id bigint      REFERENCES feed_comments(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((post_id IS NULL) <> (comment_id IS NULL))
);
CREATE UNIQUE INDEX feed_reports_post ON feed_reports(user_id, post_id) WHERE post_id IS NOT NULL;
CREATE UNIQUE INDEX feed_reports_comment ON feed_reports(user_id, comment_id) WHERE comment_id IS NOT NULL;
