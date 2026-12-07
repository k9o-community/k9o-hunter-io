-- hunter-io: initial schema
-- Schema: k9o_<proj_id>_ext_hunter_io
-- Only email-verifier results are cached; each row is keyed to the verified email so erasure can find it.

CREATE TABLE IF NOT EXISTS hunter_io_cache (
  cache_key   TEXT        NOT NULL PRIMARY KEY,
  email       TEXT        NOT NULL,
  result      JSONB       NOT NULL,
  cached_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hunter_io_cache_expires ON hunter_io_cache (expires_at);

CREATE TABLE IF NOT EXISTS hunter_io_quota_usage (
  date            DATE    NOT NULL PRIMARY KEY,
  calls_used      BIGINT  NOT NULL DEFAULT 0,
  last_call_type  TEXT
);
