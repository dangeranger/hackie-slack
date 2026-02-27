import { describe, expect, it } from "vitest";
import { canProceedToConsent, isRateLimited } from "../src/lib/policy";

describe("policy rules", () => {
  it("enforces rate limits using configured thresholds", () => {
    const config = { maxEmail24h: 1, maxEmail7d: 3, maxIp10m: 20 };

    expect(
      isRateLimited(
        { emailCount24h: 0, emailCount7d: 0, ipCount10m: 0 },
        config,
      ),
    ).toBe(false);
    expect(
      isRateLimited(
        { emailCount24h: 1, emailCount7d: 0, ipCount10m: 0 },
        config,
      ),
    ).toBe(true);
    expect(
      isRateLimited(
        { emailCount24h: 0, emailCount7d: 3, ipCount10m: 0 },
        config,
      ),
    ).toBe(true);
    expect(
      isRateLimited(
        { emailCount24h: 0, emailCount7d: 0, ipCount10m: 20 },
        config,
      ),
    ).toBe(true);
  });

  it("allows consent only for pending/confirmed statuses", () => {
    expect(canProceedToConsent("PENDING_CONFIRM")).toBe(true);
    expect(canProceedToConsent("CONFIRMED")).toBe(true);
    expect(canProceedToConsent("CONSENTED")).toBe(false);
    expect(canProceedToConsent("SUPPRESSED")).toBe(false);
    expect(canProceedToConsent("EXPIRED")).toBe(false);
  });
});
