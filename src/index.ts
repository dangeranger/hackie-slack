import { Hono } from "hono";
import cocMarkdown from "./content/code-of-conduct.md";
import {
  addSuppression,
  claimInviteToken,
  countRecentRequestsByEmail,
  countRecentRequestsByIp,
  createInviteRequest,
  createInviteToken,
  deleteExpiredTokens,
  deleteOldEventLogs,
  deleteStaleInviteEventLogs,
  deleteStaleInviteRequests,
  deleteStaleInviteTokens,
  getTokenLookup,
  getWorkspaceStats,
  isEmailSuppressed,
  logEvent,
  markAllRequestTokensUsed,
  markInviteConfirmed,
  markInviteConsented,
  markInviteSuppressed,
  upsertWorkspaceStats,
} from "./lib/db";
import { sendConfirmationEmail } from "./lib/email";
import {
  renderConfirmActionPage,
  renderConsentPage,
  renderGenericSuccessPage,
  renderInvalidTokenPage,
  renderLandingPage,
  renderOptOutConfirmPage,
  renderOptOutSuccessPage,
  renderServerErrorPage,
} from "./lib/html";
import { canProceedToConsent, isRateLimited } from "./lib/policy";
import {
  createOpaqueToken,
  encryptEmail,
  hashIdentifier,
  hashToken,
  isValidEmail,
  normalizeEmail,
} from "./lib/security";
import { fetchSlackStats } from "./lib/slack";
import { verifyTurnstile } from "./lib/turnstile";
import type { Env, EventType } from "./lib/types";

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const EMAIL_LIMIT_WINDOW_24H_MS = 24 * 60 * 60 * 1000;
const EMAIL_LIMIT_WINDOW_7D_MS = 7 * 24 * 60 * 60 * 1000;
const IP_LIMIT_WINDOW_10M_MS = 10 * 60 * 1000;
const MAX_EMAIL_REQUESTS_24H = 1;
const MAX_EMAIL_REQUESTS_7D = 3;
const MAX_IP_REQUESTS_10M = 20;
const TOKEN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const STALE_INVITE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const EVENT_LOG_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const REQUIRED_CONFIG_KEYS = [
  "TURNSTILE_SECRET",
  "TURNSTILE_SITE_KEY",
  "SLACK_BOT_TOKEN",
  "SLACK_SHARED_INVITE_URL",
  "EMAIL_FROM",
  "APP_BASE_URL",
  "COC_VERSION",
  "EMAIL_ENCRYPTION_KEY",
  "EMAIL_HASH_KEY",
] as const;

const app = new Hono<{ Bindings: Env }>();

app.onError(async (error, c) => {
  console.error("unhandled request error", error);
  await logEventSafe(c.env.DB, {
    requestId: null,
    eventType: "ERROR",
    metadata: {
      scope: "http",
      path: c.req.path,
      method: c.req.method,
      message: String(error),
    },
  });

  return htmlPage(
    c,
    (cspNonce) =>
      renderServerErrorPage({
        analyticsToken: c.env.ANALYTICS_TOKEN,
        cspNonce,
      }),
    500,
  );
});

app.get("/", async (c) => {
  const stats = await getWorkspaceStats(c.env.DB);
  return htmlPage(c, (cspNonce) =>
    renderLandingPage({
      stats,
      siteKey: c.env.TURNSTILE_SITE_KEY,
      analyticsToken: c.env.ANALYTICS_TOKEN,
      cspNonce,
    }),
  );
});

app.post("/api/invite-request", async (c) => {
  const sameOriginResponse = requireSameOrigin(c);
  if (sameOriginResponse) {
    return sameOriginResponse;
  }

  const now = Date.now();
  const form = await c.req.formData();
  const emailInput = String(form.get("email") ?? "");
  const turnstileToken = String(form.get("cf-turnstile-response") ?? "");

  if (!isValidEmail(emailInput)) {
    return htmlPage(c, (cspNonce) =>
      renderGenericSuccessPage({
        analyticsToken: c.env.ANALYTICS_TOKEN,
        cspNonce,
      }),
    );
  }

  const email = normalizeEmail(emailInput);
  const emailHash = await hashIdentifier(email, c.env.EMAIL_HASH_KEY);
  const remoteIp = c.req.header("CF-Connecting-IP") ?? null;
  const ipHash = await hashIdentifier(
    remoteIp ?? "unknown",
    c.env.EMAIL_HASH_KEY,
  );

  const turnstile = await verifyTurnstile(
    c.env.TURNSTILE_SECRET,
    turnstileToken,
    remoteIp,
  );
  if (!turnstile.success) {
    await logEventSafe(c.env.DB, {
      requestId: null,
      eventType: "TURNSTILE_REJECTED",
      metadata: { emailHash, errorCodes: turnstile.errorCodes },
    });
    const stats = await getWorkspaceStats(c.env.DB);

    return htmlPage(
      c,
      (cspNonce) =>
        renderLandingPage({
          stats,
          siteKey: c.env.TURNSTILE_SITE_KEY,
          statusMessage: "Verification failed. Please try again.",
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  if (await isEmailSuppressed(c.env.DB, emailHash)) {
    await logEventSafe(c.env.DB, {
      requestId: null,
      eventType: "SUPPRESSED_BLOCK",
      metadata: { emailHash },
    });
    return htmlPage(c, (cspNonce) =>
      renderGenericSuccessPage({
        analyticsToken: c.env.ANALYTICS_TOKEN,
        cspNonce,
      }),
    );
  }

  const [emailCount24h, emailCount7d, ipCount10m] = await Promise.all([
    countRecentRequestsByEmail(
      c.env.DB,
      emailHash,
      now - EMAIL_LIMIT_WINDOW_24H_MS,
    ),
    countRecentRequestsByEmail(
      c.env.DB,
      emailHash,
      now - EMAIL_LIMIT_WINDOW_7D_MS,
    ),
    countRecentRequestsByIp(c.env.DB, ipHash, now - IP_LIMIT_WINDOW_10M_MS),
  ]);

  if (
    isRateLimited(
      { emailCount24h, emailCount7d, ipCount10m },
      {
        maxEmail24h: MAX_EMAIL_REQUESTS_24H,
        maxEmail7d: MAX_EMAIL_REQUESTS_7D,
        maxIp10m: MAX_IP_REQUESTS_10M,
      },
    )
  ) {
    await logEventSafe(c.env.DB, {
      requestId: null,
      eventType: "RATE_LIMITED",
      metadata: {
        emailHash,
        ipHash,
        emailCount24h,
        emailCount7d,
        ipCount10m,
      },
    });
    return htmlPage(c, (cspNonce) =>
      renderGenericSuccessPage({
        analyticsToken: c.env.ANALYTICS_TOKEN,
        cspNonce,
      }),
    );
  }

  const requestId = crypto.randomUUID();
  const confirmToken = await createOpaqueToken();
  const optOutToken = await createOpaqueToken();
  const confirmTokenHash = await hashToken(confirmToken);
  const optOutTokenHash = await hashToken(optOutToken);

  try {
    const encryptedEmail = await encryptEmail(
      email,
      c.env.EMAIL_ENCRYPTION_KEY,
    );

    await createInviteRequest(c.env.DB, {
      id: requestId,
      emailHash,
      emailEncrypted: encryptedEmail,
      ipHash,
      userAgent: c.req.header("User-Agent") ?? null,
      createdAt: now,
      status: "PENDING_CONFIRM",
    });

    await Promise.all([
      createInviteToken(c.env.DB, {
        id: crypto.randomUUID(),
        requestId,
        tokenHash: confirmTokenHash,
        tokenType: "CONFIRM",
        expiresAt: now + TOKEN_TTL_MS,
        createdAt: now,
      }),
      createInviteToken(c.env.DB, {
        id: crypto.randomUUID(),
        requestId,
        tokenHash: optOutTokenHash,
        tokenType: "OPTOUT",
        expiresAt: now + TOKEN_TTL_MS,
        createdAt: now,
      }),
    ]);

    const continueUrl = new URL("/confirm", c.env.APP_BASE_URL);
    continueUrl.searchParams.set("token", confirmToken);

    const optOutUrl = new URL("/optout", c.env.APP_BASE_URL);
    optOutUrl.searchParams.set("token", optOutToken);

    await sendConfirmationEmail(c.env.EMAIL, {
      from: c.env.EMAIL_FROM,
      to: email,
      continueUrl: continueUrl.toString(),
      optOutUrl: optOutUrl.toString(),
      appBaseUrl: c.env.APP_BASE_URL,
    });

    await Promise.all([
      logEventSafe(c.env.DB, {
        requestId,
        eventType: "REQUEST_CREATED",
        metadata: { emailHash, ipHash },
      }),
      logEventSafe(c.env.DB, {
        requestId,
        eventType: "EMAIL_SENT",
        metadata: {
          continueUrlHost: continueUrl.host,
          optOutUrlHost: optOutUrl.host,
        },
      }),
    ]);
  } catch (error) {
    console.error("invite request flow failed", error);
    await logEventSafe(c.env.DB, {
      requestId,
      eventType: "ERROR",
      metadata: { scope: "invite-request", message: String(error) },
    });
  }

  return htmlPage(c, (cspNonce) =>
    renderGenericSuccessPage({
      analyticsToken: c.env.ANALYTICS_TOKEN,
      cspNonce,
    }),
  );
});

app.get("/confirm", async (c) => {
  const token = c.req.query("token");
  if (!token) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const tokenLookup = await getTokenLookup(
    c.env.DB,
    await hashToken(token),
    "CONFIRM",
  );
  if (!tokenLookup || tokenLookup.expiresAt < Date.now()) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  if (
    tokenLookup.requestStatus === "SUPPRESSED" ||
    tokenLookup.requestStatus === "EXPIRED"
  ) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  if (tokenLookup.requestStatus === "CONSENTED") {
    return c.redirect(c.env.SLACK_SHARED_INVITE_URL, 302);
  }

  return htmlPage(c, (cspNonce) =>
    renderConfirmActionPage({
      token,
      analyticsToken: c.env.ANALYTICS_TOKEN,
      cspNonce,
    }),
  );
});

app.post("/confirm", async (c) => {
  const sameOriginResponse = requireSameOrigin(c);
  if (sameOriginResponse) {
    return sameOriginResponse;
  }

  const form = await c.req.formData();
  const token = String(form.get("token") ?? "");
  if (!token) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const tokenLookup = await getTokenLookup(
    c.env.DB,
    await hashToken(token),
    "CONFIRM",
  );
  if (!tokenLookup || tokenLookup.expiresAt < Date.now()) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  if (
    tokenLookup.requestStatus === "SUPPRESSED" ||
    tokenLookup.requestStatus === "EXPIRED"
  ) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const now = Date.now();
  if (tokenLookup.requestStatus === "PENDING_CONFIRM") {
    await markInviteConfirmed(c.env.DB, tokenLookup.requestId, now);
    await logEventSafe(c.env.DB, {
      requestId: tokenLookup.requestId,
      eventType: "CONFIRMED",
      metadata: {},
    });
  }

  if (tokenLookup.requestStatus === "CONSENTED") {
    return c.redirect(c.env.SLACK_SHARED_INVITE_URL, 302);
  }

  return htmlPage(c, (cspNonce) =>
    renderConsentPage({
      token,
      cocVersion: c.env.COC_VERSION,
      cocMarkdown,
      analyticsToken: c.env.ANALYTICS_TOKEN,
      cspNonce,
    }),
  );
});

app.post("/api/consent", async (c) => {
  const sameOriginResponse = requireSameOrigin(c);
  if (sameOriginResponse) {
    return sameOriginResponse;
  }

  const form = await c.req.formData();
  const token = String(form.get("token") ?? "");
  const cocVersion = String(form.get("coc_version") ?? "");
  const accepted = String(form.get("accepted") ?? "").toLowerCase() === "true";

  if (!token || !accepted || cocVersion !== c.env.COC_VERSION) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const tokenHash = await hashToken(token);
  const tokenLookup = await getTokenLookup(c.env.DB, tokenHash, "CONFIRM");
  if (!tokenLookup || tokenLookup.expiresAt < Date.now()) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  if (!canProceedToConsent(tokenLookup.requestStatus)) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const now = Date.now();
  const claimedRows = await claimInviteToken(c.env.DB, {
    tokenHash,
    tokenType: "CONFIRM",
    usedAt: now,
    now,
  });
  if (claimedRows !== 1) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  if (tokenLookup.requestStatus === "PENDING_CONFIRM") {
    await markInviteConfirmed(c.env.DB, tokenLookup.requestId, now);
  }

  await markAllRequestTokensUsed(c.env.DB, tokenLookup.requestId, now);
  await markInviteConsented(
    c.env.DB,
    tokenLookup.requestId,
    now,
    c.env.COC_VERSION,
  );

  await logEventSafe(c.env.DB, {
    requestId: tokenLookup.requestId,
    eventType: "COC_ACCEPTED",
    metadata: { cocVersion: c.env.COC_VERSION },
  });

  return c.redirect(c.env.SLACK_SHARED_INVITE_URL, 302);
});

app.get("/optout", async (c) => {
  const token = c.req.query("token");
  if (!token) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const tokenLookup = await getTokenLookup(
    c.env.DB,
    await hashToken(token),
    "OPTOUT",
  );
  if (!tokenLookup || tokenLookup.expiresAt < Date.now()) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  return htmlPage(c, (cspNonce) =>
    renderOptOutConfirmPage({
      token,
      analyticsToken: c.env.ANALYTICS_TOKEN,
      cspNonce,
    }),
  );
});

app.post("/optout", async (c) => {
  const sameOriginResponse = requireSameOrigin(c);
  if (sameOriginResponse) {
    return sameOriginResponse;
  }

  const form = await c.req.formData();
  const token = String(form.get("token") ?? "");
  if (!token) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const tokenHash = await hashToken(token);
  const tokenLookup = await getTokenLookup(c.env.DB, tokenHash, "OPTOUT");
  if (!tokenLookup || tokenLookup.expiresAt < Date.now()) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  const now = Date.now();
  const claimedRows = await claimInviteToken(c.env.DB, {
    tokenHash,
    tokenType: "OPTOUT",
    usedAt: now,
    now,
  });
  if (claimedRows !== 1) {
    return htmlPage(
      c,
      (cspNonce) =>
        renderInvalidTokenPage({
          analyticsToken: c.env.ANALYTICS_TOKEN,
          cspNonce,
        }),
      400,
    );
  }

  await addSuppression(c.env.DB, {
    emailHash: tokenLookup.emailHash,
    reason: "USER_OPTOUT",
    createdAt: now,
    sourceRequestId: tokenLookup.requestId,
  });
  await markAllRequestTokensUsed(c.env.DB, tokenLookup.requestId, now);
  await markInviteSuppressed(c.env.DB, tokenLookup.requestId);

  await logEventSafe(c.env.DB, {
    requestId: tokenLookup.requestId,
    eventType: "OPTOUT",
    metadata: { emailHash: tokenLookup.emailHash },
  });

  return htmlPage(c, (cspNonce) =>
    renderOptOutSuccessPage({
      analyticsToken: c.env.ANALYTICS_TOKEN,
      cspNonce,
    }),
  );
});

app.get("/healthz", (c) => {
  const missingConfig = getMissingConfig(c.env);
  return c.json(
    {
      ok: missingConfig.length === 0,
    },
    missingConfig.length === 0 ? 200 : 503,
  );
});

export default {
  async fetch(
    request: Request,
    env: Env,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const missingConfig = getMissingConfig(env);

    if (missingConfig.length > 0 && url.pathname !== "/healthz") {
      const response = new Response("Service misconfigured", { status: 503 });
      response.headers.set("x-request-id", requestId);
      response.headers.set("cache-control", "no-store");
      response.headers.set("x-content-type-options", "nosniff");
      return response;
    }

    const response = await app.fetch(request, env, executionContext);
    response.headers.set("x-request-id", requestId);
    return response;
  },
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const now = Date.now();

    try {
      const cleanupResult = await runRetentionCleanup(env.DB, now);
      await logEventSafe(env.DB, {
        requestId: null,
        eventType: "RETENTION_CLEANUP",
        metadata: cleanupResult,
      });
    } catch (error) {
      console.error("retention cleanup failed", error);
      await logEventSafe(env.DB, {
        requestId: null,
        eventType: "ERROR",
        metadata: { scope: "retention-cleanup", message: String(error) },
      });
    }

    if (!env.SLACK_BOT_TOKEN?.trim()) {
      await logEventSafe(env.DB, {
        requestId: null,
        eventType: "STATS_REFRESH_FAILED",
        metadata: { message: "SLACK_BOT_TOKEN missing" },
      });
      return;
    }

    try {
      const slackStats = await fetchSlackStats(env.SLACK_BOT_TOKEN);
      await upsertWorkspaceStats(env.DB, {
        memberCount: slackStats.memberCount,
        onlineCountEstimate: slackStats.onlineCountEstimate,
        updatedAt: now,
        sourceNote: slackStats.sourceNote,
      });

      await logEventSafe(env.DB, {
        requestId: null,
        eventType: "STATS_REFRESHED",
        metadata: {
          memberCount: slackStats.memberCount,
          onlineCountEstimate: slackStats.onlineCountEstimate,
          sourceNote: slackStats.sourceNote,
        },
      });
    } catch (error) {
      console.error("stats refresh failed", error);
      const current = await getWorkspaceStats(env.DB);
      await upsertWorkspaceStats(env.DB, {
        memberCount: current.memberCount,
        onlineCountEstimate: current.onlineCountEstimate,
        updatedAt: now,
        sourceNote: `stale:${String(error).slice(0, 96)}`,
      });

      await logEventSafe(env.DB, {
        requestId: null,
        eventType: "STATS_REFRESH_FAILED",
        metadata: {
          message: String(error),
        },
      });
    }
  },
};

async function logEventSafe(
  db: D1Database,
  input: {
    requestId: string | null;
    eventType: EventType;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await logEvent(db, {
      id: crypto.randomUUID(),
      requestId: input.requestId,
      eventType: input.eventType,
      metadataJson: JSON.stringify(input.metadata),
      createdAt: Date.now(),
    });
  } catch (error) {
    console.error("event-log write failed", error, input.eventType);
  }
}

function htmlPage(
  c: { body: (body: string, status?: number) => Response },
  renderer: (cspNonce: string) => string,
  status = 200,
): Response {
  const cspNonce = newCspNonce();
  return htmlResponse(c, renderer(cspNonce), cspNonce, status);
}

function htmlResponse(
  c: { body: (body: string, status?: number) => Response },
  html: string,
  cspNonce: string,
  status = 200,
): Response {
  const response = c.body(html, status);
  response.headers.set("content-type", "text/html; charset=utf-8");
  response.headers.set(
    "content-security-policy",
    [
      "default-src 'none'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
      `style-src 'self' 'nonce-${cspNonce}'`,
      "frame-src https://challenges.cloudflare.com",
      "connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com",
      "img-src 'self' data:",
      "font-src 'self'",
      "upgrade-insecure-requests",
    ].join("; "),
  );
  response.headers.set("strict-transport-security", "max-age=31536000");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("x-dns-prefetch-control", "off");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set(
    "permissions-policy",
    "geolocation=(), microphone=(), camera=()",
  );
  response.headers.set("cross-origin-opener-policy", "same-origin");
  response.headers.set("cross-origin-resource-policy", "same-origin");
  response.headers.set("cache-control", "no-store");
  return response;
}

function newCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const value of bytes) {
    binary += String.fromCharCode(value);
  }
  return btoa(binary);
}

function getMissingConfig(env: Env): string[] {
  const missing: string[] = REQUIRED_CONFIG_KEYS.filter(
    (key) => !env[key]?.trim(),
  );
  if (env.APP_BASE_URL?.trim()) {
    try {
      const baseUrl = new URL(env.APP_BASE_URL);
      if (baseUrl.protocol !== "https:") {
        missing.push("APP_BASE_URL(https-required)");
      }
    } catch {
      missing.push("APP_BASE_URL(invalid-url)");
    }
  }
  if (env.SLACK_SHARED_INVITE_URL?.trim()) {
    try {
      const inviteUrl = new URL(env.SLACK_SHARED_INVITE_URL);
      if (inviteUrl.protocol !== "https:") {
        missing.push("SLACK_SHARED_INVITE_URL(https-required)");
      }
    } catch {
      missing.push("SLACK_SHARED_INVITE_URL(invalid-url)");
    }
  }
  return Array.from(new Set(missing));
}

async function runRetentionCleanup(
  db: D1Database,
  now: number,
): Promise<Record<string, number>> {
  const tokenExpiryCutoff = now - TOKEN_RETENTION_MS;
  const staleInviteCutoff = now - STALE_INVITE_RETENTION_MS;
  const eventLogCutoff = now - EVENT_LOG_RETENTION_MS;

  const expiredTokensDeleted = await deleteExpiredTokens(db, tokenExpiryCutoff);
  const staleInviteEventLogsDeleted = await deleteStaleInviteEventLogs(
    db,
    staleInviteCutoff,
  );
  const staleInviteTokensDeleted = await deleteStaleInviteTokens(
    db,
    staleInviteCutoff,
  );
  const staleInviteRequestsDeleted = await deleteStaleInviteRequests(
    db,
    staleInviteCutoff,
  );
  const oldEventLogsDeleted = await deleteOldEventLogs(db, eventLogCutoff);

  return {
    expiredTokensDeleted,
    staleInviteEventLogsDeleted,
    staleInviteTokensDeleted,
    staleInviteRequestsDeleted,
    oldEventLogsDeleted,
    tokenExpiryCutoff,
    staleInviteCutoff,
    eventLogCutoff,
  };
}

function requireSameOrigin(c: {
  req: { header: (name: string) => string | undefined };
  env: Env;
  text: (text: string, status?: number) => Response;
}): Response | null {
  const expectedOrigin = new URL(c.env.APP_BASE_URL).origin;
  const originHeader = c.req.header("Origin");
  if (originHeader) {
    return hasMatchingOrigin(originHeader, expectedOrigin)
      ? null
      : c.text("Forbidden", 403);
  }

  const refererHeader = c.req.header("Referer");
  if (refererHeader) {
    return hasMatchingOrigin(refererHeader, expectedOrigin)
      ? null
      : c.text("Forbidden", 403);
  }

  return c.text("Forbidden", 403);
}

function hasMatchingOrigin(value: string, expectedOrigin: string): boolean {
  try {
    return new URL(value).origin === expectedOrigin;
  } catch {
    return false;
  }
}
