import { describe, expect, it } from "vitest";
import {
  createOpaqueToken,
  encryptEmail,
  hashIdentifier,
  hashToken,
  isValidEmail,
  normalizeEmail,
} from "../src/lib/security";

describe("security helpers", () => {
  it("normalizes and validates emails", () => {
    expect(normalizeEmail("  USER@Example.ORG  ")).toBe("user@example.org");
    expect(isValidEmail("user@example.org")).toBe(true);
    expect(isValidEmail("invalid-email")).toBe(false);
  });

  it("creates opaque tokens and deterministic token hashes", async () => {
    const token = await createOpaqueToken();
    expect(token.length).toBeGreaterThan(30);

    const first = await hashToken(token);
    const second = await hashToken(token);
    expect(first).toEqual(second);
  });

  it("uses versioned keyed hashes for identifiers", async () => {
    const first = await hashIdentifier("user@example.org", "pepper-key");
    const second = await hashIdentifier("user@example.org", "pepper-key");
    const withDifferentKey = await hashIdentifier(
      "user@example.org",
      "pepper-key-2",
    );

    expect(first).toBe(second);
    expect(first.startsWith("v1:")).toBe(true);
    expect(first).not.toBe(withDifferentKey);
  });

  it("encrypts email using versioned payload format", async () => {
    const key = "1x0000000000000000000000000000000AA";
    const ciphertext = await encryptEmail("user@example.org", key);
    expect(ciphertext.startsWith("v1.")).toBe(true);
    expect(ciphertext.split(".")).toHaveLength(3);
  });
});
