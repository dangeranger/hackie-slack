CREATE INDEX IF NOT EXISTS idx_invite_tokens_expires_at
  ON invite_tokens(expires_at);

CREATE INDEX IF NOT EXISTS idx_invite_requests_status_created_at
  ON invite_requests(status, created_at);

CREATE INDEX IF NOT EXISTS idx_event_log_created_at
  ON event_log(created_at);
