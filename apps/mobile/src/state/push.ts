import { createPushEnvironmentAtoms } from "@akeru/client-runtime/state/push";
import type { EnvironmentId } from "@akeru/contracts";
import { Atom } from "effect/unstable/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";

export const pushEnvironment = createPushEnvironmentAtoms(connectionAtomRuntime);

/**
 * Environments that accepted this device for remote push and have APNs keys.
 * They notify through APNs, so the app posts no local notice of its own for them.
 */
export const pushEnabledEnvironmentsAtom = Atom.make<ReadonlySet<EnvironmentId>>(
  new Set<EnvironmentId>(),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:push-enabled-environments"));

export function setPushEnabled(environmentId: EnvironmentId, enabled: boolean): void {
  const current = appAtomRegistry.get(pushEnabledEnvironmentsAtom);
  if (current.has(environmentId) === enabled) return;
  const next = new Set(current);
  if (enabled) next.add(environmentId);
  else next.delete(environmentId);
  appAtomRegistry.set(pushEnabledEnvironmentsAtom, next);
}
