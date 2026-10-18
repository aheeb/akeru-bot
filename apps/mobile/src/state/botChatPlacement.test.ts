import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@akeru/client-runtime/state/models";
import type { EnvironmentId, ServerConfig } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botChatPlacement } from "./botChatPlacement";

const env = "env-1" as EnvironmentId;
const other = "env-2" as EnvironmentId;
const model = { instanceId: "codex", model: "gpt-6-sol" };
const project = (id: string, environmentId = env, defaultModelSelection: unknown = null) =>
  ({ id, environmentId, defaultModelSelection }) as unknown as EnvironmentProject;
const thread = (projectId: string, updatedAt: string, environmentId = env) =>
  ({
    projectId,
    updatedAt,
    environmentId,
    modelSelection: model,
  }) as unknown as EnvironmentThreadShell;

describe("botChatPlacement", () => {
  it("uses the most recently used project in the environment and its chat's model", () => {
    const placement = botChatPlacement(
      [project("old"), project("recent"), project("elsewhere", other)],
      [
        thread("old", "2026-10-16T09:00:00.000Z"),
        thread("recent", "2026-10-16T11:00:00.000Z"),
        thread("elsewhere", "2026-10-16T12:00:00.000Z", other),
      ],
      env,
    );
    expect(placement.project?.id).toBe("recent");
    expect(placement.modelSelection).toEqual(model);
  });

  it("prefers the project's own default model and falls back to any project", () => {
    const projectModel = { instanceId: "claude", model: "opus" };
    expect(botChatPlacement([project("only", env, projectModel)], [], env)).toEqual({
      project: project("only", env, projectModel),
      modelSelection: projectModel,
    });
    expect(botChatPlacement([project("elsewhere", other)], [], env)).toEqual({
      project: null,
      modelSelection: null,
    });
  });

  it("falls back to the server's default model when the stored one can't run", () => {
    const config = {
      providers: [
        {
          instanceId: "claude",
          driver: "claude",
          enabled: true,
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
          models: [
            { slug: "sonnet", name: "Sonnet" },
            { slug: "opus", name: "Opus", isDefault: true },
          ],
        },
      ],
      settings: { providerInstances: {} },
    } as unknown as ServerConfig;
    // The project remembers a Codex model, but this server has no Codex provider.
    const placement = botChatPlacement([project("only", env, model)], [], env, config);
    expect(placement.modelSelection).toEqual({ instanceId: "claude", model: "opus" });
  });
});
