interface SlackUser {
  id: string;
  deleted?: boolean;
  is_bot?: boolean;
  name?: string;
}

interface SlackUsersListResponse {
  ok: boolean;
  error?: string;
  members?: SlackUser[];
  response_metadata?: {
    next_cursor?: string;
  };
}

interface SlackPresenceResponse {
  ok: boolean;
  error?: string;
  presence?: "active" | "away";
}

export interface SlackStatsResult {
  memberCount: number;
  onlineCountEstimate: number;
  sourceNote: string;
}

const SLACK_REQUEST_TIMEOUT_MS = 10_000;
const SLACK_MAX_RETRIES = 4;
const SLACK_BASE_BACKOFF_MS = 500;
const MAX_PRESENCE_FAILURE_RATIO = 0.25;

export async function fetchSlackStats(
  botToken: string,
  maxPresenceChecks = 200,
): Promise<SlackStatsResult> {
  if (!botToken?.trim()) {
    throw new Error("Slack bot token is missing");
  }

  const users = await listUsers(botToken);
  const humans = users.filter(
    (user) => !user.deleted && !user.is_bot && user.id !== "USLACKBOT",
  );

  if (humans.length === 0) {
    return {
      memberCount: 0,
      onlineCountEstimate: 0,
      sourceNote: "slack-empty",
    };
  }

  const sample = humans.slice(0, Math.min(maxPresenceChecks, humans.length));
  let onlineInSample = 0;
  let successfulPresenceChecks = 0;
  let failedPresenceChecks = 0;

  for (const member of sample) {
    try {
      const presence = await getPresence(botToken, member.id);
      successfulPresenceChecks += 1;
      if (presence === "active") {
        onlineInSample += 1;
      }
    } catch {
      failedPresenceChecks += 1;
    }
  }

  if (successfulPresenceChecks === 0) {
    throw new Error("Slack presence check failed for all sampled users");
  }

  const failureRatio = failedPresenceChecks / sample.length;
  if (failureRatio > MAX_PRESENCE_FAILURE_RATIO) {
    throw new Error(
      `Slack presence check failure ratio too high: ${failedPresenceChecks}/${sample.length}`,
    );
  }

  const estimated = Math.round(
    (onlineInSample / successfulPresenceChecks) * humans.length,
  );

  return {
    memberCount: humans.length,
    onlineCountEstimate: Math.min(humans.length, Math.max(0, estimated)),
    sourceNote: `sampled:${sample.length}/${humans.length};presence_ok:${successfulPresenceChecks};presence_fail:${failedPresenceChecks}`,
  };
}

async function listUsers(botToken: string): Promise<SlackUser[]> {
  const users: SlackUser[] = [];
  let cursor = "";

  do {
    const url = new URL("https://slack.com/api/users.list");
    url.searchParams.set("limit", "200");
    if (cursor) {
      url.searchParams.set("cursor", cursor);
    }

    const response = await slackFetch<SlackUsersListResponse>(
      botToken,
      url.toString(),
    );
    if (!response.ok) {
      throw new Error(
        `Slack users.list failed: ${response.error ?? "unknown_error"}`,
      );
    }

    users.push(...(response.members ?? []));
    cursor = response.response_metadata?.next_cursor ?? "";
  } while (cursor);

  return users;
}

async function getPresence(
  botToken: string,
  userId: string,
): Promise<"active" | "away"> {
  const url = new URL("https://slack.com/api/users.getPresence");
  url.searchParams.set("user", userId);

  const response = await slackFetch<SlackPresenceResponse>(
    botToken,
    url.toString(),
  );
  if (!response.ok) {
    throw new Error(
      `Slack users.getPresence failed: ${response.error ?? "unknown_error"}`,
    );
  }

  return response.presence === "active" ? "active" : "away";
}

async function slackFetch<T>(botToken: string, url: string): Promise<T> {
  for (let attempt = 0; attempt <= SLACK_MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      SLACK_REQUEST_TIMEOUT_MS,
    );
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${botToken}`,
        },
        signal: controller.signal,
      });

      const shouldRetryForStatus =
        response.status === 429 || response.status >= 500;
      if (shouldRetryForStatus && attempt < SLACK_MAX_RETRIES) {
        const waitMs = getRetryDelayMs(
          response.headers.get("retry-after"),
          attempt,
        );
        await sleep(waitMs);
        continue;
      }

      const body = (await response.json()) as {
        ok?: boolean;
        error?: string;
      } & T;

      const shouldRetryForBody =
        body.ok === false &&
        [
          "ratelimited",
          "internal_error",
          "request_timeout",
          "fatal_error",
        ].includes(body.error ?? "");

      if (shouldRetryForBody && attempt < SLACK_MAX_RETRIES) {
        const waitMs = getRetryDelayMs(
          response.headers.get("retry-after"),
          attempt,
        );
        await sleep(waitMs);
        continue;
      }

      if (!response.ok) {
        throw new Error(`Slack API HTTP ${response.status}`);
      }

      return body as T;
    } catch (error) {
      if (attempt >= SLACK_MAX_RETRIES || !isRetryableError(error)) {
        throw error;
      }
      await sleep(getRetryDelayMs(null, attempt));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error("Slack API request failed after retries");
}

function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.name === "AbortError" ||
    error.message.includes("timed out") ||
    error.message.includes("network") ||
    error.message.includes("fetch")
  );
}

function getRetryDelayMs(
  retryAfterHeader: string | null,
  attempt: number,
): number {
  const retryAfterSeconds = Number(retryAfterHeader);
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return Math.min(30_000, retryAfterSeconds * 1_000);
  }

  const exponential = SLACK_BASE_BACKOFF_MS * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(30_000, exponential + jitter);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
