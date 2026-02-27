export type InviteRequestStatus =
  | 'PENDING_CONFIRM'
  | 'CONFIRMED'
  | 'CONSENTED'
  | 'SUPPRESSED'
  | 'EXPIRED';

export type TokenType = 'CONFIRM' | 'OPTOUT';

export type EventType =
  | 'REQUEST_CREATED'
  | 'EMAIL_SENT'
  | 'CONFIRMED'
  | 'COC_ACCEPTED'
  | 'OPTOUT'
  | 'RATE_LIMITED'
  | 'SUPPRESSED_BLOCK'
  | 'TURNSTILE_REJECTED'
  | 'ERROR'
  | 'RETENTION_CLEANUP'
  | 'STATS_REFRESHED'
  | 'STATS_REFRESH_FAILED';

export interface Env {
  DB: D1Database;
  EMAIL: SendEmail;
  TURNSTILE_SECRET: string;
  TURNSTILE_SITE_KEY: string;
  SLACK_BOT_TOKEN: string;
  SLACK_SHARED_INVITE_URL: string;
  EMAIL_FROM: string;
  APP_BASE_URL: string;
  COC_VERSION: string;
  EMAIL_ENCRYPTION_KEY: string;
  EMAIL_HASH_KEY: string;
  ANALYTICS_TOKEN?: string;
}

export interface WorkspaceStats {
  memberCount: number;
  onlineCountEstimate: number;
  updatedAt: number;
  sourceNote: string | null;
}

export interface InviteRequestRow {
  id: string;
  emailHash: string;
  status: InviteRequestStatus;
  createdAt: number;
  confirmedAt: number | null;
  consentedAt: number | null;
  cocVersion: string | null;
}

export interface TokenLookup {
  tokenId: string;
  requestId: string;
  tokenType: TokenType;
  expiresAt: number;
  usedAt: number | null;
  requestStatus: InviteRequestStatus;
  emailHash: string;
}
