import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject } from "@akeru/client-runtime/state/shell";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ModelSelection,
  type ServerConfig,
} from "@akeru/contracts";

import { isQueuedThreadCreationSendable } from "../../state/thread-outbox-model";
import {
  buildFeedbackMessageText,
  buildFeedbackQueuedMessage,
  chooseFeedbackProject,
  describeFeedbackScreen,
  feedbackProjectKey,
  resolveFeedbackModelSelection,
} from "./feedbackMessage";

function project(id: string, title: string, workspaceRoot: string): EnvironmentProject {
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  } as EnvironmentProject;
}

const notes = project("notes", "Notes", "/Users/leo/dev/notes");
// Bot workspaces live under ~/.akeru; only the folder name counts.
const botHome = project("bot", "Inbox bot", "/Users/leo/.akeru/userdata/bots/inbox");
const repo = project("repo", "bot", "/Users/leo/dev/akeru-bot");

describe("chooseFeedbackProject", () => {
  it("keeps the project picked last on this device", () => {
    expect(chooseFeedbackProject([notes, repo], feedbackProjectKey(notes))).toBe(notes);
  });

  it("falls back to the Akeru repo when the stored project is gone", () => {
    expect(chooseFeedbackProject([notes, botHome, repo], "env-1:deleted")).toBe(repo);
  });

  it("matches Akeru by title too", () => {
    const titled = project("titled", "Akeru Bot", "/Users/leo/dev/app");
    expect(chooseFeedbackProject([notes, titled], null)).toBe(titled);
  });

  it("never falls back to an arbitrary project", () => {
    expect(chooseFeedbackProject([notes, botHome], null)).toBeNull();
    expect(chooseFeedbackProject([notes, botHome], "env-1:deleted")).toBeNull();
    expect(chooseFeedbackProject([], null)).toBeNull();
  });
});

describe("resolveFeedbackModelSelection", () => {
  const config = {
    providers: [
      {
        instanceId: "codex",
        driver: "codex",
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
        models: [
          { slug: "gpt-mini", name: "GPT Mini", capabilities: null },
          { slug: "gpt-main", name: "GPT Main", isDefault: true, capabilities: null },
        ],
      },
    ],
    settings: DEFAULT_SERVER_SETTINGS,
  } as unknown as ServerConfig;

  it("uses the server default model for a project without one", () => {
    expect(resolveFeedbackModelSelection(config, repo)).toMatchObject({
      instanceId: "codex",
      model: "gpt-main",
    });
  });

  it("keeps the project's own usable model", () => {
    const withDefault = {
      ...repo,
      defaultModelSelection: { instanceId: "codex", model: "gpt-mini" } as ModelSelection,
    };
    expect(resolveFeedbackModelSelection(config, withDefault)).toMatchObject({
      model: "gpt-mini",
    });
  });

  it("returns null when no model can run", () => {
    expect(resolveFeedbackModelSelection(null, repo)).toBeNull();
  });
});

describe("buildFeedbackMessageText", () => {
  it("adds the context block after the user's words", () => {
    expect(
      buildFeedbackMessageText("  The send button overlaps the keyboard.  ", {
        screen: "Thread · /threads/env-1/t-1",
        appName: "Akeru",
        appVersion: "1.0.4",
        updateId: null,
        iosVersion: "26.1",
      }),
    ).toBe(
      [
        "The send button overlaps the keyboard.",
        "",
        "---",
        "Feedback from the Akeru iPhone app.",
        "Screen: Thread · /threads/env-1/t-1",
        "App: Akeru 1.0.4 · update built-in · iOS 26.1",
        "Fix this in the iPhone app, check it in the iOS Simulator, then publish the fix with `vp run mobile:ota:publish` so the phone gets it on its next cold start. Skip publishing if the fix needs a native rebuild and say so instead.",
      ].join("\n"),
    );
  });

  it("names the running over-the-air update", () => {
    expect(
      buildFeedbackMessageText("x", {
        screen: "Home · /",
        appName: "Akeru",
        appVersion: "1.0.4",
        updateId: "abc-123",
        iosVersion: "26.1",
      }),
    ).toContain("App: Akeru 1.0.4 · update abc-123 · iOS 26.1");
  });
});

describe("buildFeedbackQueuedMessage", () => {
  it("queues a sendable new project chat in the checkout with full access", () => {
    const modelSelection = { instanceId: "codex", model: "gpt-main" } as ModelSelection;
    const attachment = {
      id: "img-1",
      type: "image" as const,
      name: "screenshot.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 3,
      dataUrl: "data:image/jpeg;base64,AAAA",
      previewUri: "data:image/jpeg;base64,AAAA",
    };
    const message = buildFeedbackQueuedMessage({
      project: repo,
      text: "Fix it",
      modelSelection,
      attachments: [attachment],
      metadata: {
        threadId: "thread-1",
        messageId: "message-1",
        commandId: "command-1",
        createdAt: "2026-10-17T10:00:00.000Z",
      },
    });
    expect(message).toEqual({
      environmentId: "env-1",
      threadId: "thread-1",
      messageId: "message-1",
      commandId: "command-1",
      text: "Fix it",
      attachments: [attachment],
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      creation: {
        projectId: "repo",
        projectTitle: "bot",
        projectCwd: "/Users/leo/dev/akeru-bot",
        workspaceMode: "local",
        branch: null,
        worktreePath: null,
      },
      createdAt: "2026-10-17T10:00:00.000Z",
    });
    expect(isQueuedThreadCreationSendable(message)).toBe(true);
  });
});

describe("describeFeedbackScreen", () => {
  it("names the focused route chain and the path", () => {
    const state = {
      index: 1,
      routes: [
        { name: "Home" },
        {
          name: "SettingsSheet",
          state: {
            routes: [
              {
                name: "SettingsContent",
                state: { index: 1, routes: [{ name: "Settings" }, { name: "SettingsAppearance" }] },
              },
            ],
          },
        },
      ],
    };
    expect(describeFeedbackScreen(state, "/settings/appearance")).toBe(
      "SettingsSheet › SettingsContent › SettingsAppearance · /settings/appearance",
    );
  });

  it("still says something without navigation state", () => {
    expect(describeFeedbackScreen(undefined, "/")).toBe("/");
    expect(describeFeedbackScreen(undefined, null)).toBe("unknown");
  });
});
