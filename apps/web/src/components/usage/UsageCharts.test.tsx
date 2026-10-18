import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { planDisplayLabel, UsagePlanMeters } from "./UsageCharts";

describe("UsagePlanMeters", () => {
  it("renders the ChatGPT logo without a public asset request", () => {
    const markup = renderToStaticMarkup(
      <UsagePlanMeters
        limits={{
          provider: "openai-codex",
          status: "ok",
          plan: "Pro",
          message: null,
          windows: [],
        }}
      />,
    );

    expect(markup).toContain("ChatGPT · Pro");
    expect(markup).toContain("<svg");
    expect(markup).not.toContain("/provider-icons/openai.svg");
  });

  it("names a plan instead of showing its internal id", () => {
    expect(planDisplayLabel("self_serve_business_prolite")).toBe("Business");
    expect(planDisplayLabel("plus")).toBe("Plus");
    expect(planDisplayLabel("SuperGrok")).toBe("SuperGrok");
    expect(planDisplayLabel("mystery_tier_v2")).toBeNull();
    expect(planDisplayLabel(null)).toBeNull();

    const markup = renderToStaticMarkup(
      <UsagePlanMeters
        limits={{
          provider: "openai-codex",
          status: "ok",
          plan: "self_serve_business_prolite",
          message: null,
          windows: [],
        }}
      />,
    );
    expect(markup).toContain("ChatGPT · Business");
    expect(markup).not.toContain("self_serve");
  });
});
