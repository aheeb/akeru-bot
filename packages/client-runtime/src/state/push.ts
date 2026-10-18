import { WS_METHODS } from "@akeru/contracts";
import type { Atom } from "effect/unstable/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** Registers this device's APNs token with an environment so it can push bot notices. */
export function createPushEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    registerDevice: createEnvironmentRpcCommand(runtime, {
      label: "push:register-device",
      tag: WS_METHODS.pushRegisterDevice,
    }),
    unregisterDevice: createEnvironmentRpcCommand(runtime, {
      label: "push:unregister-device",
      tag: WS_METHODS.pushUnregisterDevice,
    }),
  };
}
