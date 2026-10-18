import * as Layer from "effect/Layer";

import { ProactiveCheckInsLive } from "./ProactiveCheckIns.ts";
import { QuietRunsLive } from "./QuietRuns.ts";
import { RoutineRepositoryLive } from "./RepositoryLive.ts";
import { RoutineRuntimeLive } from "./RuntimeLive.ts";
import { RoutineRuntimeAdapterLive } from "./RuntimeAdapterLive.ts";
import { RoutineTriggersLive } from "./RoutineTriggers.ts";

const RoutineRuntimeWithDependenciesLive = RoutineRuntimeLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      RoutineRepositoryLive,
      RoutineRuntimeAdapterLive.pipe(Layer.provide(RoutineRepositoryLive)),
    ),
  ),
);

/**
 * The routine scheduler plus the webhook and email triggers that start runs on
 * events, and the quiet-run services behind bot follow-ups and check-ins.
 */
export const RoutineLayerLive = Layer.mergeAll(
  RoutineTriggersLive,
  QuietRunsLive,
  ProactiveCheckInsLive,
).pipe(
  Layer.provideMerge(RoutineRuntimeWithDependenciesLive),
  Layer.provide(RoutineRepositoryLive),
);
