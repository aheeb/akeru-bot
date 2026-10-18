import { EnvironmentAuthorizationError } from "@akeru/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/unstable/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { remoteHealthView } from "./RemoteHealthSection.logic";

describe("remoteHealthView", () => {
  it("hides the section while the first check runs", () => {
    expect(remoteHealthView(AsyncResult.initial(true))).toEqual({ kind: "hidden" });
  });

  it("hides the section on installs that are not remote", () => {
    expect(remoteHealthView(AsyncResult.success({ applicable: false, report: null }))).toEqual({
      kind: "hidden",
    });
  });

  it("hides the section when this session may not read access health", () => {
    const error = new EnvironmentAuthorizationError({
      message: "The authenticated token is missing required scope: access:read.",
      requiredScope: "access:read",
    });
    expect(remoteHealthView(AsyncResult.failure(Cause.fail(error)))).toEqual({ kind: "hidden" });
  });

  it("reports other failures without their raw message", () => {
    expect(remoteHealthView(AsyncResult.failure(Cause.fail(new Error("socket closed"))))).toEqual({
      kind: "unavailable",
    });
  });
});
