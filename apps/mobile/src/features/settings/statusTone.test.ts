import { describe, expect, it } from "vite-plus/test";

import {
  environmentStatusTone,
  imageHealthTone,
  providerAccessTone,
  settingsCommandError,
} from "./statusTone";

const t = (message: string) => message;

describe("status tones", () => {
  it("shows green only for a working connection or a verified provider", () => {
    expect(environmentStatusTone("connected")).toBe("success");
    expect(environmentStatusTone("reconnecting")).toBe("pending");
    expect(environmentStatusTone("error")).toBe("error");
    expect(environmentStatusTone("offline")).toBe("error");
    expect(environmentStatusTone("available")).toBe("neutral");
    expect(providerAccessTone("ready")).toBe("success");
    expect(providerAccessTone("unverified")).toBe("warning");
    expect(providerAccessTone("expired")).toBe("error");
    expect(providerAccessTone("not-connected")).toBe("neutral");
    expect(imageHealthTone("secondary")).toBe("neutral");
    expect(imageHealthTone("error")).toBe("error");
  });
});

describe("settingsCommandError", () => {
  it("replaces a missing-scope failure with a plain way forward", () => {
    const error = Object.assign(new Error("missing required scope: orchestration:operate"), {
      _tag: "EnvironmentAuthorizationError",
    });
    expect(settingsCommandError(error, t, "fallback")).toBe(
      "This device can't change that. Pair it again from Akeru Bot on your computer.",
    );
  });

  it("keeps the server's reason and falls back when there is none", () => {
    expect(settingsCommandError(new Error("Login expired"), t, "fallback")).toBe("Login expired");
    expect(settingsCommandError(new Error("  "), t, "fallback")).toBe("fallback");
    expect(settingsCommandError("nope", t, "fallback")).toBe("fallback");
  });
});
