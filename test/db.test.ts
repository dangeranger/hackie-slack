import { describe, expect, it } from "vitest";
import {
  claimInviteToken,
  deleteExpiredTokens,
  deleteOldEventLogs,
  deleteStaleInviteEventLogs,
  deleteStaleInviteRequests,
  deleteStaleInviteTokens,
} from "../src/lib/db";

interface RunCall {
  sql: string;
  params: unknown[];
}

function createMockDb(changes: number[]) {
  const calls: RunCall[] = [];
  const queue = [...changes];
  const db = {
    prepare(sql: string) {
      return {
        bind: (...params: unknown[]) => ({
          run: async () => {
            calls.push({ sql, params });
            return {
              meta: { changes: queue.shift() ?? 0 },
            };
          },
        }),
      };
    },
  } as unknown as D1Database;
  return { db, calls };
}

describe("db retention and token claim helpers", () => {
  it("claims invite tokens atomically with single conditional update", async () => {
    const { db, calls } = createMockDb([1]);
    const changed = await claimInviteToken(db, {
      tokenHash: "token-hash",
      tokenType: "CONFIRM",
      usedAt: 1000,
      now: 900,
    });

    expect(changed).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("used_at IS NULL");
    expect(calls[0].sql).toContain("expires_at >= ?");
    expect(calls[0].params).toEqual([1000, "token-hash", "CONFIRM", 900]);
  });

  it("runs retention deletes and returns affected-row counts", async () => {
    const { db, calls } = createMockDb([2, 3, 4, 5, 6]);

    const expiredTokensDeleted = await deleteExpiredTokens(db, 100);
    const staleEventLogsDeleted = await deleteStaleInviteEventLogs(db, 200);
    const staleTokensDeleted = await deleteStaleInviteTokens(db, 300);
    const staleRequestsDeleted = await deleteStaleInviteRequests(db, 400);
    const oldEventLogsDeleted = await deleteOldEventLogs(db, 500);

    expect(expiredTokensDeleted).toBe(2);
    expect(staleEventLogsDeleted).toBe(3);
    expect(staleTokensDeleted).toBe(4);
    expect(staleRequestsDeleted).toBe(5);
    expect(oldEventLogsDeleted).toBe(6);

    expect(calls[0].sql).toContain("DELETE FROM invite_tokens");
    expect(calls[0].sql).toContain("WHERE expires_at < ?");
    expect(calls[1].sql).toContain("DELETE FROM event_log");
    expect(calls[1].sql).toContain(
      "status IN ('PENDING_CONFIRM', 'CONFIRMED', 'EXPIRED')",
    );
    expect(calls[2].sql).toContain("DELETE FROM invite_tokens");
    expect(calls[2].sql).toContain(
      "status IN ('PENDING_CONFIRM', 'CONFIRMED', 'EXPIRED')",
    );
    expect(calls[3].sql).toContain("DELETE FROM invite_requests");
    expect(calls[3].sql).toContain(
      "status IN ('PENDING_CONFIRM', 'CONFIRMED', 'EXPIRED')",
    );
    expect(calls[4].sql).toContain("DELETE FROM event_log");
    expect(calls[4].sql).toContain("WHERE created_at < ?");
  });
});
