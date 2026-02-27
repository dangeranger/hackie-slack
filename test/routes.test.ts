import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getWorkspaceStats: vi.fn(),
  createInviteRequest: vi.fn(),
  createInviteToken: vi.fn(),
  deleteExpiredTokens: vi.fn(),
  deleteOldEventLogs: vi.fn(),
  deleteStaleInviteEventLogs: vi.fn(),
  deleteStaleInviteRequests: vi.fn(),
  deleteStaleInviteTokens: vi.fn(),
  isEmailSuppressed: vi.fn(),
  countRecentRequestsByEmail: vi.fn(),
  countRecentRequestsByIp: vi.fn(),
  getTokenLookup: vi.fn(),
  claimInviteToken: vi.fn(),
  markInviteConfirmed: vi.fn(),
  markAllRequestTokensUsed: vi.fn(),
  markInviteConsented: vi.fn(),
  addSuppression: vi.fn(),
  markInviteSuppressed: vi.fn(),
  upsertWorkspaceStats: vi.fn(),
  logEvent: vi.fn(),
  sendConfirmationEmail: vi.fn(),
  verifyTurnstile: vi.fn(),
  fetchSlackStats: vi.fn(),
}));

vi.mock("../src/content/code-of-conduct.md", () => ({
  default: "# Code of Conduct\n\nBe respectful.",
}));

vi.mock("../src/lib/db", () => ({
  getWorkspaceStats: mocks.getWorkspaceStats,
  createInviteRequest: mocks.createInviteRequest,
  createInviteToken: mocks.createInviteToken,
  deleteExpiredTokens: mocks.deleteExpiredTokens,
  deleteOldEventLogs: mocks.deleteOldEventLogs,
  deleteStaleInviteEventLogs: mocks.deleteStaleInviteEventLogs,
  deleteStaleInviteRequests: mocks.deleteStaleInviteRequests,
  deleteStaleInviteTokens: mocks.deleteStaleInviteTokens,
  isEmailSuppressed: mocks.isEmailSuppressed,
  countRecentRequestsByEmail: mocks.countRecentRequestsByEmail,
  countRecentRequestsByIp: mocks.countRecentRequestsByIp,
  getTokenLookup: mocks.getTokenLookup,
  claimInviteToken: mocks.claimInviteToken,
  markInviteConfirmed: mocks.markInviteConfirmed,
  markAllRequestTokensUsed: mocks.markAllRequestTokensUsed,
  markInviteConsented: mocks.markInviteConsented,
  addSuppression: mocks.addSuppression,
  markInviteSuppressed: mocks.markInviteSuppressed,
  upsertWorkspaceStats: mocks.upsertWorkspaceStats,
  logEvent: mocks.logEvent,
}));

vi.mock("../src/lib/email", () => ({
  sendConfirmationEmail: mocks.sendConfirmationEmail,
}));

vi.mock("../src/lib/turnstile", () => ({
  verifyTurnstile: mocks.verifyTurnstile,
}));

vi.mock("../src/lib/slack", () => ({
  fetchSlackStats: mocks.fetchSlackStats,
}));

import worker from "../src/index";

function createEnv() {
  return {
    DB: {} as D1Database,
    EMAIL: {} as SendEmail,
    TURNSTILE_SECRET: "secret",
    TURNSTILE_SITE_KEY: "site-key",
    SLACK_BOT_TOKEN: "xoxb-token",
    SLACK_SHARED_INVITE_URL:
      "https://join.slack.com/t/example/shared_invite/test",
    EMAIL_FROM: "noreply@example.org",
    APP_BASE_URL: "https://slack.example.org",
    COC_VERSION: "2026-02-16",
    EMAIL_ENCRYPTION_KEY: "1x0000000000000000000000000000000AA",
    EMAIL_HASH_KEY: "hash-key",
    ANALYTICS_TOKEN: "",
  };
}

function createCtx(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
}

function sameOriginHeaders() {
  return {
    "content-type": "application/x-www-form-urlencoded",
    origin: "https://slack.example.org",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getWorkspaceStats.mockResolvedValue({
    memberCount: 10,
    onlineCountEstimate: 3,
    updatedAt: Date.now(),
    sourceNote: "ok",
  });
  mocks.verifyTurnstile.mockResolvedValue({ success: true, errorCodes: [] });
  mocks.isEmailSuppressed.mockResolvedValue(false);
  mocks.countRecentRequestsByEmail.mockResolvedValue(0);
  mocks.countRecentRequestsByIp.mockResolvedValue(0);
  mocks.createInviteRequest.mockResolvedValue(undefined);
  mocks.createInviteToken.mockResolvedValue(undefined);
  mocks.deleteExpiredTokens.mockResolvedValue(0);
  mocks.deleteOldEventLogs.mockResolvedValue(0);
  mocks.deleteStaleInviteEventLogs.mockResolvedValue(0);
  mocks.deleteStaleInviteRequests.mockResolvedValue(0);
  mocks.deleteStaleInviteTokens.mockResolvedValue(0);
  mocks.logEvent.mockResolvedValue(undefined);
  mocks.sendConfirmationEmail.mockResolvedValue(undefined);
  mocks.fetchSlackStats.mockResolvedValue({
    memberCount: 10,
    onlineCountEstimate: 3,
    sourceNote: "sampled",
  });
  mocks.getTokenLookup.mockResolvedValue(null);
  mocks.claimInviteToken.mockResolvedValue(1);
  mocks.markInviteConfirmed.mockResolvedValue(undefined);
  mocks.markAllRequestTokensUsed.mockResolvedValue(undefined);
  mocks.markInviteConsented.mockResolvedValue(undefined);
  mocks.addSuppression.mockResolvedValue(undefined);
  mocks.markInviteSuppressed.mockResolvedValue(undefined);
});

describe("routes", () => {
  it("processes invite request and sends email", async () => {
    const body = new URLSearchParams({
      email: "person@example.org",
      "cf-turnstile-response": "token-ok",
    });

    const response = await worker.fetch(
      new Request("https://slack.example.org/api/invite-request", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(200);
    expect(mocks.sendConfirmationEmail).toHaveBeenCalledTimes(1);
    expect(mocks.createInviteRequest).toHaveBeenCalledTimes(1);
    expect(await response.text()).toContain("Check your email");
  });

  it("rejects invite request without same-origin headers", async () => {
    const body = new URLSearchParams({
      email: "person@example.org",
      "cf-turnstile-response": "token-ok",
    });

    const response = await worker.fetch(
      new Request("https://slack.example.org/api/invite-request", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(403);
    expect(mocks.sendConfirmationEmail).not.toHaveBeenCalled();
  });

  it("renders GET /confirm without mutating state", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-confirm",
      requestId: "req-1",
      tokenType: "CONFIRM",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "PENDING_CONFIRM",
      emailHash: "hash",
    });

    const response = await worker.fetch(
      new Request("https://slack.example.org/confirm?token=confirm-token", {
        method: "GET",
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(200);
    expect(mocks.markInviteConfirmed).not.toHaveBeenCalled();
    expect(await response.text()).toContain("Confirm your request");
  });

  it("handles POST /confirm and renders consent page", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-confirm",
      requestId: "req-1",
      tokenType: "CONFIRM",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "PENDING_CONFIRM",
      emailHash: "hash",
    });

    const body = new URLSearchParams({ token: "confirm-token" });
    const response = await worker.fetch(
      new Request("https://slack.example.org/confirm", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(200);
    expect(mocks.markInviteConfirmed).toHaveBeenCalledTimes(1);
    expect(await response.text()).toContain("One more step");
  });

  it("rejects POST /confirm without same-origin headers", async () => {
    const body = new URLSearchParams({ token: "confirm-token" });
    const response = await worker.fetch(
      new Request("https://slack.example.org/confirm", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(403);
  });

  it("redirects to Slack invite after valid consent", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-confirm",
      requestId: "req-3",
      tokenType: "CONFIRM",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "CONFIRMED",
      emailHash: "hash-3",
    });

    const body = new URLSearchParams({
      token: "confirm-token",
      coc_version: "2026-02-16",
      accepted: "true",
    });

    const response = await worker.fetch(
      new Request("https://slack.example.org/api/consent", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://join.slack.com/t/example/shared_invite/test",
    );
    expect(mocks.claimInviteToken).toHaveBeenCalledTimes(1);
    expect(mocks.markInviteConsented).toHaveBeenCalledTimes(1);
  });

  it("blocks consent replay when token claim fails", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-confirm",
      requestId: "req-3",
      tokenType: "CONFIRM",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "CONFIRMED",
      emailHash: "hash-3",
    });
    mocks.claimInviteToken.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    const body = new URLSearchParams({
      token: "confirm-token",
      coc_version: "2026-02-16",
      accepted: "true",
    });

    const first = await worker.fetch(
      new Request("https://slack.example.org/api/consent", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );
    const second = await worker.fetch(
      new Request("https://slack.example.org/api/consent", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(first.status).toBe(302);
    expect(second.status).toBe(400);
  });

  it("rejects consent when origin is cross-site", async () => {
    const body = new URLSearchParams({
      token: "confirm-token",
      coc_version: "2026-02-16",
      accepted: "true",
    });

    const response = await worker.fetch(
      new Request("https://slack.example.org/api/consent", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://attacker.example",
        },
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(403);
    expect(mocks.markInviteConsented).not.toHaveBeenCalled();
  });

  it("renders GET /optout without mutating state", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-optout",
      requestId: "req-2",
      tokenType: "OPTOUT",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "PENDING_CONFIRM",
      emailHash: "hash-2",
    });

    const response = await worker.fetch(
      new Request("https://slack.example.org/optout?token=optout-token", {
        method: "GET",
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(200);
    expect(mocks.addSuppression).not.toHaveBeenCalled();
    expect(await response.text()).toContain("Confirm opt-out");
  });

  it("handles POST /optout and writes suppression", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-optout",
      requestId: "req-2",
      tokenType: "OPTOUT",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "PENDING_CONFIRM",
      emailHash: "hash-2",
    });

    const body = new URLSearchParams({ token: "optout-token" });
    const response = await worker.fetch(
      new Request("https://slack.example.org/optout", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(200);
    expect(mocks.claimInviteToken).toHaveBeenCalledTimes(1);
    expect(mocks.addSuppression).toHaveBeenCalledTimes(1);
    expect(mocks.markInviteSuppressed).toHaveBeenCalledTimes(1);
    expect(await response.text()).toContain("Opt-out confirmed");
  });

  it("blocks opt-out replay when token claim fails", async () => {
    mocks.getTokenLookup.mockResolvedValue({
      tokenId: "tok-optout",
      requestId: "req-2",
      tokenType: "OPTOUT",
      expiresAt: Date.now() + 60_000,
      usedAt: null,
      requestStatus: "PENDING_CONFIRM",
      emailHash: "hash-2",
    });
    mocks.claimInviteToken.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    const body = new URLSearchParams({ token: "optout-token" });
    const first = await worker.fetch(
      new Request("https://slack.example.org/optout", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );
    const second = await worker.fetch(
      new Request("https://slack.example.org/optout", {
        method: "POST",
        headers: sameOriginHeaders(),
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(400);
  });

  it("rejects opt-out when origin is cross-site", async () => {
    const body = new URLSearchParams({ token: "optout-token" });
    const response = await worker.fetch(
      new Request("https://slack.example.org/optout", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://attacker.example",
        },
        body,
      }),
      createEnv(),
      createCtx(),
    );

    expect(response.status).toBe(403);
    expect(mocks.addSuppression).not.toHaveBeenCalled();
  });

  it("runs retention cleanup on scheduled trigger", async () => {
    await worker.scheduled({} as ScheduledController, createEnv());

    expect(mocks.deleteExpiredTokens).toHaveBeenCalledTimes(1);
    expect(mocks.deleteStaleInviteEventLogs).toHaveBeenCalledTimes(1);
    expect(mocks.deleteStaleInviteTokens).toHaveBeenCalledTimes(1);
    expect(mocks.deleteStaleInviteRequests).toHaveBeenCalledTimes(1);
    expect(mocks.deleteOldEventLogs).toHaveBeenCalledTimes(1);
    expect(mocks.fetchSlackStats).toHaveBeenCalledTimes(1);
    expect(mocks.upsertWorkspaceStats).toHaveBeenCalledTimes(1);
  });

  it("runs retention cleanup even when Slack token is missing", async () => {
    const env = createEnv();
    env.SLACK_BOT_TOKEN = "";

    await worker.scheduled({} as ScheduledController, env);

    expect(mocks.deleteExpiredTokens).toHaveBeenCalledTimes(1);
    expect(mocks.deleteStaleInviteEventLogs).toHaveBeenCalledTimes(1);
    expect(mocks.deleteStaleInviteTokens).toHaveBeenCalledTimes(1);
    expect(mocks.deleteStaleInviteRequests).toHaveBeenCalledTimes(1);
    expect(mocks.deleteOldEventLogs).toHaveBeenCalledTimes(1);
    expect(mocks.fetchSlackStats).not.toHaveBeenCalled();
  });

  it("keeps /healthz response coarse and does not leak config keys", async () => {
    const env = createEnv();
    env.SLACK_BOT_TOKEN = "";

    const response = await worker.fetch(
      new Request("https://slack.example.org/healthz"),
      env,
      createCtx(),
    );
    const body = (await response.json()) as { ok: boolean };

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(Object.keys(body)).toEqual(["ok"]);
  });
});
