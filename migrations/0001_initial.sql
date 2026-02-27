PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS invite_requests (
  id TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL,
  email_encrypted TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('PENDING_CONFIRM', 'CONFIRMED', 'CONSENTED', 'SUPPRESSED', 'EXPIRED')),
  ip_hash TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  consented_at INTEGER,
  coc_version TEXT
);

CREATE TABLE IF NOT EXISTS invite_tokens (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_type TEXT NOT NULL CHECK(token_type IN ('CONFIRM', 'OPTOUT')),
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (request_id) REFERENCES invite_requests(id)
);

CREATE TABLE IF NOT EXISTS suppression_list (
  email_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  source_request_id TEXT,
  FOREIGN KEY (source_request_id) REFERENCES invite_requests(id)
);

CREATE TABLE IF NOT EXISTS workspace_stats (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  member_count INTEGER NOT NULL,
  online_count_estimate INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  source_note TEXT
);

CREATE TABLE IF NOT EXISTS event_log (
  id TEXT PRIMARY KEY,
  request_id TEXT,
  event_type TEXT NOT NULL,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (request_id) REFERENCES invite_requests(id)
);

CREATE INDEX IF NOT EXISTS idx_invite_requests_email_hash_created_at
  ON invite_requests(email_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invite_requests_ip_hash_created_at
  ON invite_requests(ip_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invite_tokens_hash
  ON invite_tokens(token_hash);

CREATE INDEX IF NOT EXISTS idx_invite_tokens_request_type
  ON invite_tokens(request_id, token_type);

CREATE INDEX IF NOT EXISTS idx_event_log_request_id_created_at
  ON event_log(request_id, created_at DESC);

INSERT OR IGNORE INTO workspace_stats (id, member_count, online_count_estimate, updated_at, source_note)
VALUES (1, 0, 0, strftime('%s', 'now') * 1000, 'initial');
