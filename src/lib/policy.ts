import type { InviteRequestStatus } from "./types";

export interface RateLimitSnapshot {
  emailCount24h: number;
  emailCount7d: number;
  ipCount10m: number;
}

export interface RateLimitConfig {
  maxEmail24h: number;
  maxEmail7d: number;
  maxIp10m: number;
}

export function isRateLimited(
  snapshot: RateLimitSnapshot,
  config: RateLimitConfig,
): boolean {
  return (
    snapshot.emailCount24h >= config.maxEmail24h ||
    snapshot.emailCount7d >= config.maxEmail7d ||
    snapshot.ipCount10m >= config.maxIp10m
  );
}

export function canProceedToConsent(status: InviteRequestStatus): boolean {
  return status === "PENDING_CONFIRM" || status === "CONFIRMED";
}
