import type { EnvironmentProject } from "@akeru/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { HomeProjectScope } from "./homeThreadList";
import { projectChatEntry } from "./project-chat-entry";

function scope(id: string): HomeProjectScope {
  const project: EnvironmentProject = {
    environmentId: EnvironmentId.make("environment-local"),
    id: ProjectId.make(id),
    title: `Project ${id}`,
    workspaceRoot: `/workspaces/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
  return {
    key: id,
    title: project.title,
    representative: project,
    projects: [project],
    projectRefs: [{ environmentId: project.environmentId, projectId: project.id }],
  };
}

describe("projectChatEntry", () => {
  it("skips the project picker when there is exactly one project", () => {
    expect(projectChatEntry([scope("solo")], "share-1")).toEqual({
      screen: "NewTaskDraft",
      params: {
        environmentId: "environment-local",
        projectId: "solo",
        title: "Project solo",
        incomingShareId: "share-1",
      },
    });
  });

  it("opens the picker when there are several projects or none", () => {
    expect(projectChatEntry([scope("a"), scope("b")])).toEqual({ screen: "NewTask", params: {} });
    expect(projectChatEntry([], "share-1")).toEqual({
      screen: "NewTask",
      params: { incomingShareId: "share-1" },
    });
  });
});
