interface TurnstileVerifyResponse {
  success: boolean;
  "error-codes"?: string[];
}

const TURNSTILE_VERIFY_TIMEOUT_MS = 8_000;

export async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp: string | null,
): Promise<{ success: boolean; errorCodes: string[] }> {
  if (!token) {
    return { success: false, errorCodes: ["missing-input-response"] };
  }

  const payload = {
    secret,
    response: token,
    remoteip: remoteIp ?? undefined,
  };

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    TURNSTILE_VERIFY_TIMEOUT_MS,
  );

  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      return { success: false, errorCodes: [`http_${response.status}`] };
    }

    const body = (await response.json()) as TurnstileVerifyResponse;
    return {
      success: body.success,
      errorCodes: body["error-codes"] ?? [],
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { success: false, errorCodes: ["request_timeout"] };
    }
    return { success: false, errorCodes: ["request_failed"] };
  } finally {
    clearTimeout(timeout);
  }
}
