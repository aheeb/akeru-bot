import { describe, expect, it } from "vite-plus/test";

import { formatReset, planName, planTitle } from "./usagePlanPresentation";

const t = (message: string, params?: Readonly<Record<string, string | number>>) =>
  message.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key] ?? ""));

describe("planName", () => {
  it("turns raw plan ids into the tier people know", () => {
    expect(planName("self_serve_business_prolite")).toBe("Business");
    expect(planName("prolite")).toBe("Plus");
    expect(planName("pro")).toBe("Pro");
    expect(planName("free")).toBe("Free");
    expect(planName("enterprise")).toBe("Enterprise");
  });

  it("title-cases unknown ids and keeps display names", () => {
    expect(planName("self_serve_starter_pack")).toBe("Starter Pack");
    expect(planName("Free")).toBe("Free");
    expect(planName("SuperGrok")).toBe("SuperGrok");
  });

  it("joins the provider and plan in the section title", () => {
    expect(
      planTitle({
        provider: "openai-codex",
        status: "ok",
        plan: "self_serve_business_prolite",
        message: null,
        windows: [],
      }),
    ).toBe("ChatGPT · Business");
    expect(
      planTitle({ provider: "xai", status: "ok", plan: null, message: null, windows: [] }),
    ).toBe("Grok");
  });
});

describe("formatReset", () => {
  const now = Date.parse("2026-10-16T12:00:00Z");
  it("reads hours, then days", () => {
    expect(formatReset("2026-10-16T15:00:00Z", t, now)).toBe("Resets in 3h");
    expect(formatReset("2026-10-22T12:00:00Z", t, now)).toBe("Resets in 6d");
    expect(formatReset(null, t, now)).toBe("Reset time unknown");
    expect(formatReset("2026-10-16T11:00:00Z", t, now)).toBe("Resets soon");
  });
});
