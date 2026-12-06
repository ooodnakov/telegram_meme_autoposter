import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, formatErrorDetail } from "@/lib/api";

describe("api client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes FastAPI 422 validation error arrays into readable strings", () => {
    const detail = formatErrorDetail({
      detail: [
        { loc: ["body", "scheduled_at"], msg: "Field required", type: "missing" },
        { loc: ["body", "path"], msg: "String should have at least 1 character" },
      ],
    });
    expect(detail).toBe(
      "body.scheduled_at: Field required; body.path: String should have at least 1 character",
    );
  });

  it("throws ApiError with normalized message on 422 JSON responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: [{ loc: ["body", "scheduled_at"], msg: "Invalid datetime" }],
        }),
        {
          status: 422,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    await expect(api.scheduleQueue("photos/a.jpg", "bad")).rejects.toMatchObject({
      status: 422,
      detail: "body.scheduled_at: Invalid datetime",
      message: "body.scheduled_at: Invalid datetime",
    });
  });

  it("rejects unexpected non-JSON 200 HTML responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );

    await expect(api.getStats()).rejects.toBeInstanceOf(ApiError);
  });

  it("passes q and origin query params for getEvents and preserves JSON headers", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [],
          page: 2,
          per_page: 50,
          total_pages: 2,
          total_items: 1,
          origins: ["queue", "batch"],
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    const payload = await api.getEvents(2, { q: "  batch  ", origin: "queue" });
    expect(payload.origins).toEqual(["queue", "batch"]);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/events?page=2&q=batch&origin=queue");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(init?.credentials).toBe("same-origin");
  });

  it("fetches public config from /api/config", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ botUsername: "my_meme_bot", defaultLanguage: "en" }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    const config = await api.getPublicConfig();
    expect(config).toEqual({ botUsername: "my_meme_bot", defaultLanguage: "en" });
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/config");
  });
});
