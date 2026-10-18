import type { SandboxSettings } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botWorkspaceOptions,
  cloudSandboxConnected,
  effectiveBotSandbox,
  graphicalSandboxesReady,
} from "./computerDetails.logic";

const EMPTY_PROVIDERS = {
  e2b: { environment: [] },
  daytona: { environment: [] },
  vercel: { environment: [] },
  upstash: { environment: [] },
  ascii: { environment: [] },
  railway: { environment: [] },
  tenki: { environment: [] },
} satisfies SandboxSettings["providers"];

const settings = (providers: Partial<SandboxSettings["providers"]> = {}): SandboxSettings => ({
  defaultProvider: "local",
  autoIdle: true,
  providers: { ...EMPTY_PROVIDERS, ...providers },
});

const daytonaKey = (value: string, valueRedacted?: boolean) => ({
  daytona: {
    environment: [
      {
        name: "DAYTONA_API_KEY",
        value,
        sensitive: true,
        ...(valueRedacted ? { valueRedacted } : {}),
      },
    ],
  },
});

describe("computer details workspace", () => {
  it("resolves a bot on the default to the environment's default sandbox", () => {
    expect(effectiveBotSandbox(null, { defaultProvider: "daytona" })).toBe("daytona");
    expect(effectiveBotSandbox("e2b", { defaultProvider: "daytona" })).toBe("e2b");
    expect(effectiveBotSandbox(null, null)).toBe("local");
  });

  it("counts a sandbox as connected only when its saved key is present", () => {
    expect(cloudSandboxConnected(settings(), "daytona")).toBe(false);
    expect(cloudSandboxConnected(settings(daytonaKey("  ")), "daytona")).toBe(false);
    expect(cloudSandboxConnected(settings(daytonaKey("", true)), "daytona")).toBe(true);
    expect(cloudSandboxConnected(settings(daytonaKey("key")), "daytona")).toBe(true);
    expect(cloudSandboxConnected(null, "daytona")).toBe(false);
  });

  it("offers the default, the local machine, and connected sandboxes", () => {
    expect(botWorkspaceOptions(settings(), "default")).toEqual(["default", "local"]);
    expect(botWorkspaceOptions(settings(daytonaKey("", true)), "local")).toEqual([
      "default",
      "local",
      "daytona",
    ]);
  });

  it("keeps a disconnected current choice so the picker never goes blank", () => {
    expect(botWorkspaceOptions(settings(), "e2b")).toEqual(["default", "local", "e2b"]);
  });

  it("lists only connected sandboxes that have a screen", () => {
    expect(graphicalSandboxesReady(settings())).toEqual([]);
    expect(graphicalSandboxesReady(settings(daytonaKey("key")))).toEqual(["daytona"]);
  });
});
