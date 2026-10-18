import type { ImageProviderStatus, SubscriptionProviderStatus } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  imageProviderDetails,
  imageProviderStatusCopy,
  providerAccountLabel,
  providerActionLabels,
  providerNextStep,
  providerSignInLabel,
} from "./settingsCopy";

const t = (message: string, params?: Readonly<Record<string, string | number>>) =>
  message.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key] ?? ""));

function login(overrides: Partial<SubscriptionProviderStatus> = {}): SubscriptionProviderStatus {
  return {
    provider: "openai-codex",
    connected: true,
    authMode: "oauth",
    dependentBots: [],
    dependentRoutines: [],
    ...overrides,
  };
}

function image(overrides: Partial<ImageProviderStatus> = {}): ImageProviderStatus {
  return {
    provider: "chatgpt",
    label: "ChatGPT",
    connected: true,
    enabled: true,
    health: "detected",
    operations: ["generate", "edit"],
    ...overrides,
  };
}

describe("provider connection copy", () => {
  it("names how the environment signs in without auth jargon", () => {
    expect(providerSignInLabel(login())).toBe("Signed in");
    expect(providerSignInLabel(login({ authMode: "api-key" }))).toBe("API key");
    expect(providerSignInLabel(login({ connected: false }))).toBeNull();
    expect(providerSignInLabel(undefined)).toBe("Status unavailable");
  });

  it("shows an account only when it reads like one", () => {
    expect(providerAccountLabel(login({ accountLabel: "leo@example.com" as never }))).toBe(
      "leo@example.com",
    );
    expect(
      providerAccountLabel(
        login({ accountLabel: "3c80a0f9-3650-4c00-87bd-46d6ca37a5e5" as never }),
      ),
    ).toBeNull();
  });

  it("labels actions and keeps the next step pointing at them", () => {
    expect(providerActionLabels("openai-codex", login())).toEqual({
      connect: "Reconnect",
      apiKey: "Use an API key instead",
      check: "Check connection",
    });
    expect(providerActionLabels("xai", login({ authMode: "api-key" }))).toMatchObject({
      connect: "Sign in instead",
      apiKey: "Replace API key",
    });
    expect(providerActionLabels("opencode-go", undefined)).toMatchObject({
      connect: "Connect",
      apiKey: null,
    });
    expect(providerNextStep("unverified", false, "guide")).toContain("Check connection");
    expect(providerNextStep("expired", true, "guide")).toContain("Replace API key");
    expect(providerNextStep("ready", false, "guide")).toBe("guide");
  });
});

describe("image provider copy", () => {
  it("shows a status row only when the switch does not say it all", () => {
    expect(imageProviderStatusCopy(image(), false, false, t)).toBeNull();
    expect(imageProviderStatusCopy(image({ connected: false }), true, false, t)).toMatchObject({
      tone: "warning",
      title: "Not connected",
    });
    expect(imageProviderStatusCopy(image(), true, false, t)).toMatchObject({
      tone: "warning",
      title: "Not checked yet",
    });
    expect(
      imageProviderStatusCopy(
        image({ health: "healthy", healthTest: { status: "passed" } as never }),
        true,
        false,
        t,
      ),
    ).toBeNull();
    expect(imageProviderStatusCopy(image({ health: "expired" }), true, false, t)).toMatchObject({
      tone: "error",
      title: "Sign-in expired",
    });
    expect(imageProviderStatusCopy(undefined, true, true, t)?.title).toBe("Unavailable");
  });

  it("lists capabilities, the last image, and the health check", () => {
    expect(imageProviderDetails(image(), (iso) => iso, t)).toEqual([
      ["Capabilities", "Create and edit"],
      ["Last image", "None yet"],
      ["Health check", "Not run"],
    ]);
  });
});
