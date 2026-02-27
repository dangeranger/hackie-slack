import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSlackStats } from "../src/lib/slack";

describe("fetchSlackStats", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes member count and online estimate", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);

        if (url.includes("/users.list")) {
          return new Response(
            JSON.stringify({
              ok: true,
              members: [
                { id: "U1", deleted: false, is_bot: false },
                { id: "U2", deleted: false, is_bot: false },
                { id: "B1", deleted: false, is_bot: true },
              ],
              response_metadata: { next_cursor: "" },
            }),
            { status: 200 },
          );
        }

        if (url.includes("/users.getPresence") && url.includes("U1")) {
          return new Response(
            JSON.stringify({ ok: true, presence: "active" }),
            { status: 200 },
          );
        }

        if (url.includes("/users.getPresence") && url.includes("U2")) {
          return new Response(JSON.stringify({ ok: true, presence: "away" }), {
            status: 200,
          });
        }

        return new Response(JSON.stringify({ ok: false, error: "unknown" }), {
          status: 500,
        });
      });

    const stats = await fetchSlackStats("xoxb-test", 50);

    expect(stats.memberCount).toBe(2);
    expect(stats.onlineCountEstimate).toBe(1);
    expect(stats.sourceNote).toContain("sampled");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("throws when slack API fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: "invalid_auth" }), {
        status: 200,
      }),
    );

    await expect(fetchSlackStats("bad-token")).rejects.toThrow("invalid_auth");
  });

  it("retries after rate-limit responses", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "0.01" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            members: [{ id: "U1", deleted: false, is_bot: false }],
            response_metadata: { next_cursor: "" },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, presence: "active" }), {
          status: 200,
        }),
      );

    const stats = await fetchSlackStats("xoxb-test", 50);

    expect(stats.memberCount).toBe(1);
    expect(stats.onlineCountEstimate).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
