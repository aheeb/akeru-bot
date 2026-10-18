import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@akeru/client-runtime/state/models";
import type { EnvironmentId, ModelSelection, ServerConfig } from "@akeru/contracts";

import { resolveDefaultableModelSelection } from "../lib/modelOptions";

/**
 * Where a new bot's first chat goes: the environment's most recently used
 * project. Its model is the project's default, else the latest chat's, as
 * long as the server can still run it; otherwise the server's default model.
 */
export function botChatPlacement(
  projects: ReadonlyArray<EnvironmentProject>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  environmentId: EnvironmentId,
  config?: ServerConfig | null,
) {
  const environmentThreads = threads
    .filter((thread) => thread.environmentId === environmentId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const recentProjectId = environmentThreads[0]?.projectId;
  const project =
    projects.find(
      (entry) => entry.environmentId === environmentId && entry.id === recentProjectId,
    ) ??
    projects.find((entry) => entry.environmentId === environmentId) ??
    null;
  const usable = (selection: ModelSelection | null | undefined) =>
    config ? resolveDefaultableModelSelection(config, selection ?? null) : (selection ?? null);
  const serverDefault = (): ModelSelection | null => {
    const providers = config?.providers ?? [];
    for (const provider of providers) {
      const model = provider.models.find((entry) => entry.isDefault === true);
      if (model) return { instanceId: provider.instanceId, model: model.slug };
    }
    const first = providers.find((provider) => provider.models.length > 0);
    return first?.models[0] ? { instanceId: first.instanceId, model: first.models[0].slug } : null;
  };
  const modelSelection =
    usable(project?.defaultModelSelection) ??
    usable(environmentThreads[0]?.modelSelection) ??
    serverDefault();
  return { project, modelSelection };
}
