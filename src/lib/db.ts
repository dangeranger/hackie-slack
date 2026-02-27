import type {
  EventType,
  InviteRequestRow,
  InviteRequestStatus,
  TokenLookup,
  TokenType,
  WorkspaceStats,
} from "./types";

export async function getWorkspaceStats(
  db: D1Database,
): Promise<WorkspaceStats> {
  const row = await db
    .prepare(
      `SELECT member_count, online_count_estimate, updated_at, source_note
       FROM workspace_stats
       WHERE id = 1`,
    )
    .first<{
      member_count: number;
      online_count_estimate: number;
      updated_at: number;
      source_note: string | null;
    }>();

  if (!row) {
    return {
      memberCount: 0,
      onlineCountEstimate: 0,
      updatedAt: Date.now(),
      sourceNote: "missing",
    };
  }

  return {
    memberCount: row.member_count,
    onlineCountEstimate: row.online_count_estimate,
    updatedAt: row.updated_at,
    sourceNote: row.source_note,
  };
}

export async function upsertWorkspaceStats(
  db: D1Database,
  input: {
    memberCount: number;
    onlineCountEstimate: number;
    updatedAt: number;
    sourceNote: string | null;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO workspace_stats (id, member_count, online_count_estimate, updated_at, source_note)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         member_count = excluded.member_count,
         online_count_estimate = excluded.online_count_estimate,
         updated_at = excluded.updated_at,
         source_note = excluded.source_note`,
    )
    .bind(
      input.memberCount,
      input.onlineCountEstimate,
      input.updatedAt,
      input.sourceNote,
    )
    .run();
}

export async function createInviteRequest(
  db: D1Database,
  input: {
    id: string;
    emailHash: string;
    emailEncrypted: string;
    ipHash: string;
    userAgent: string | null;
    createdAt: number;
    status: InviteRequestStatus;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO invite_requests (id, email_hash, email_encrypted, status, ip_hash, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.emailHash,
      input.emailEncrypted,
      input.status,
      input.ipHash,
      input.userAgent,
      input.createdAt,
    )
    .run();
}

export async function getInviteRequestById(
  db: D1Database,
  requestId: string,
): Promise<InviteRequestRow | null> {
  const row = await db
    .prepare(
      `SELECT id, email_hash, status, created_at, confirmed_at, consented_at, coc_version
       FROM invite_requests
       WHERE id = ?`,
    )
    .bind(requestId)
    .first<{
      id: string;
      email_hash: string;
      status: InviteRequestStatus;
      created_at: number;
      confirmed_at: number | null;
      consented_at: number | null;
      coc_version: string | null;
    }>();

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    emailHash: row.email_hash,
    status: row.status,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    consentedAt: row.consented_at,
    cocVersion: row.coc_version,
  };
}

export async function countRecentRequestsByEmail(
  db: D1Database,
  emailHash: string,
  sinceMs: number,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM invite_requests
       WHERE email_hash = ?
         AND created_at >= ?`,
    )
    .bind(emailHash, sinceMs)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function countRecentRequestsByIp(
  db: D1Database,
  ipHash: string,
  sinceMs: number,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM invite_requests
       WHERE ip_hash = ?
         AND created_at >= ?`,
    )
    .bind(ipHash, sinceMs)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function isEmailSuppressed(
  db: D1Database,
  emailHash: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT email_hash
       FROM suppression_list
       WHERE email_hash = ?`,
    )
    .bind(emailHash)
    .first<{ email_hash: string }>();
  return !!row;
}

export async function createInviteToken(
  db: D1Database,
  input: {
    id: string;
    requestId: string;
    tokenHash: string;
    tokenType: TokenType;
    expiresAt: number;
    createdAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO invite_tokens (id, request_id, token_hash, token_type, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.requestId,
      input.tokenHash,
      input.tokenType,
      input.expiresAt,
      input.createdAt,
    )
    .run();
}

export async function getTokenLookup(
  db: D1Database,
  tokenHash: string,
  tokenType?: TokenType,
): Promise<TokenLookup | null> {
  const sql = tokenType
    ? `SELECT
         t.id AS token_id,
         t.request_id,
         t.token_type,
         t.expires_at,
         t.used_at,
         r.status AS request_status,
         r.email_hash
       FROM invite_tokens t
       JOIN invite_requests r ON r.id = t.request_id
       WHERE t.token_hash = ? AND t.token_type = ?`
    : `SELECT
         t.id AS token_id,
         t.request_id,
         t.token_type,
         t.expires_at,
         t.used_at,
         r.status AS request_status,
         r.email_hash
       FROM invite_tokens t
       JOIN invite_requests r ON r.id = t.request_id
       WHERE t.token_hash = ?`;

  const statement = db.prepare(sql);
  const bound = tokenType
    ? statement.bind(tokenHash, tokenType)
    : statement.bind(tokenHash);
  const row = await bound.first<{
    token_id: string;
    request_id: string;
    token_type: TokenType;
    expires_at: number;
    used_at: number | null;
    request_status: InviteRequestStatus;
    email_hash: string;
  }>();

  if (!row) {
    return null;
  }

  return {
    tokenId: row.token_id,
    requestId: row.request_id,
    tokenType: row.token_type,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    requestStatus: row.request_status,
    emailHash: row.email_hash,
  };
}

export async function claimInviteToken(
  db: D1Database,
  input: {
    tokenHash: string;
    tokenType: TokenType;
    usedAt: number;
    now: number;
  },
): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE invite_tokens
       SET used_at = ?
       WHERE token_hash = ?
         AND token_type = ?
         AND used_at IS NULL
         AND expires_at >= ?`,
    )
    .bind(input.usedAt, input.tokenHash, input.tokenType, input.now)
    .run();

  return result.meta.changes ?? 0;
}

export async function markTokenUsed(
  db: D1Database,
  tokenId: string,
  usedAt: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE invite_tokens
       SET used_at = COALESCE(used_at, ?)
       WHERE id = ?`,
    )
    .bind(usedAt, tokenId)
    .run();
}

export async function markAllRequestTokensUsed(
  db: D1Database,
  requestId: string,
  usedAt: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE invite_tokens
       SET used_at = COALESCE(used_at, ?)
       WHERE request_id = ?`,
    )
    .bind(usedAt, requestId)
    .run();
}

export async function markInviteConfirmed(
  db: D1Database,
  requestId: string,
  confirmedAt: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE invite_requests
       SET status = CASE WHEN status = 'PENDING_CONFIRM' THEN 'CONFIRMED' ELSE status END,
           confirmed_at = COALESCE(confirmed_at, ?)
       WHERE id = ?`,
    )
    .bind(confirmedAt, requestId)
    .run();
}

export async function markInviteConsented(
  db: D1Database,
  requestId: string,
  consentedAt: number,
  cocVersion: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE invite_requests
       SET status = 'CONSENTED',
           consented_at = ?,
           coc_version = ?
       WHERE id = ?`,
    )
    .bind(consentedAt, cocVersion, requestId)
    .run();
}

export async function markInviteSuppressed(
  db: D1Database,
  requestId: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE invite_requests
       SET status = 'SUPPRESSED'
       WHERE id = ?`,
    )
    .bind(requestId)
    .run();
}

export async function addSuppression(
  db: D1Database,
  input: {
    emailHash: string;
    reason: string;
    createdAt: number;
    sourceRequestId: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO suppression_list (email_hash, reason, created_at, source_request_id)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(email_hash) DO NOTHING`,
    )
    .bind(input.emailHash, input.reason, input.createdAt, input.sourceRequestId)
    .run();
}

export async function deleteExpiredTokens(
  db: D1Database,
  expiresBefore: number,
): Promise<number> {
  const result = await db
    .prepare(
      `DELETE FROM invite_tokens
       WHERE expires_at < ?`,
    )
    .bind(expiresBefore)
    .run();
  return result.meta.changes ?? 0;
}

export async function deleteStaleInviteEventLogs(
  db: D1Database,
  createdBefore: number,
): Promise<number> {
  const result = await db
    .prepare(
      `DELETE FROM event_log
       WHERE request_id IN (
         SELECT id
         FROM invite_requests
         WHERE created_at < ?
           AND status IN ('PENDING_CONFIRM', 'CONFIRMED', 'EXPIRED')
       )`,
    )
    .bind(createdBefore)
    .run();
  return result.meta.changes ?? 0;
}

export async function deleteStaleInviteTokens(
  db: D1Database,
  createdBefore: number,
): Promise<number> {
  const result = await db
    .prepare(
      `DELETE FROM invite_tokens
       WHERE request_id IN (
         SELECT id
         FROM invite_requests
         WHERE created_at < ?
           AND status IN ('PENDING_CONFIRM', 'CONFIRMED', 'EXPIRED')
       )`,
    )
    .bind(createdBefore)
    .run();
  return result.meta.changes ?? 0;
}

export async function deleteStaleInviteRequests(
  db: D1Database,
  createdBefore: number,
): Promise<number> {
  const result = await db
    .prepare(
      `DELETE FROM invite_requests
       WHERE created_at < ?
         AND status IN ('PENDING_CONFIRM', 'CONFIRMED', 'EXPIRED')`,
    )
    .bind(createdBefore)
    .run();
  return result.meta.changes ?? 0;
}

export async function deleteOldEventLogs(
  db: D1Database,
  createdBefore: number,
): Promise<number> {
  const result = await db
    .prepare(
      `DELETE FROM event_log
       WHERE created_at < ?`,
    )
    .bind(createdBefore)
    .run();
  return result.meta.changes ?? 0;
}

export async function logEvent(
  db: D1Database,
  input: {
    id: string;
    requestId: string | null;
    eventType: EventType;
    metadataJson: string;
    createdAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO event_log (id, request_id, event_type, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.requestId,
      input.eventType,
      input.metadataJson,
      input.createdAt,
    )
    .run();
}
