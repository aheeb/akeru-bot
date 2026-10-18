import type { EnvironmentId } from "@akeru/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";

import { serverEnvironment } from "../../state/server";
import { remoteHealthView } from "./RemoteHealthSection.logic";

/** The remote doctor for one environment, reduced to what Settings shows. */
export function useRemoteHealth(environmentId: EnvironmentId) {
  const atom = serverEnvironment.remoteDoctor({ environmentId, input: {} });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  return { view: remoteHealthView(result), isPending: result.waiting, refresh };
}
