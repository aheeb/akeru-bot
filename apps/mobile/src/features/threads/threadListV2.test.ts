import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import { threadSearchMatchKey } from "@akeru/client-runtime/state/thread-search";
import {
  BotId,
  CommandId,
  EnvironmentId,
  GroupId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  isTeammateChat,
  resolveThreadListV2Status,
  sortThreadsForListV2,
  threadListV2NameKey,
} from "./threadListV2";

const environmentId = EnvironmentId.make("environment-1");

function makeThread(
  input: Partial<EnvironmentThreadShell> & Pick<EnvironmentThreadShell, "id" | "title">,
): EnvironmentThreadShell {
  return {
    environmentId,
    projectId: ProjectId.make("project-1"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    latestTurn: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    session: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...input,
  };
}

const NOW = "2026-06-02T00:00:00.000Z";

describe("resolveThreadListV2Status", () => {
  it("prioritizes approval over a running session", () => {
    const thread = makeThread({
      id: ThreadId.make("t"),
      title: "t",
      hasPendingApprovals: true,
      session: {
        threadId: ThreadId.make("t"),
        status: "running",
        providerName: "Codex",
        providerInstanceId: ProviderInstanceId.make("codex"),
        runtimeMode: "full-access",
        activeTurnId: null,
        lastError: null,
        updatedAt: NOW,
      },
    });
    expect(resolveThreadListV2Status(thread)).toBe("approval");
  });

  it("resolves ready for quiescent threads", () => {
    expect(resolveThreadListV2Status(makeThread({ id: ThreadId.make("t"), title: "t" }))).toBe(
      "ready",
    );
  });
});

describe("sortThreadsForListV2", () => {
  it("orders by creation time, newest first, ignoring activity", () => {
    const sorted = sortThreadsForListV2([
      { id: "oldest", createdAt: "2026-06-01T08:00:00.000Z" },
      { id: "newest", createdAt: "2026-06-01T12:00:00.000Z" },
      { id: "middle", createdAt: "2026-06-01T10:00:00.000Z" },
    ]);
    expect(sorted.map((thread) => thread.id)).toEqual(["newest", "middle", "oldest"]);
  });

  it("surfaces an un-settled thread at the top via its re-entry stamp", () => {
    const sorted = sortThreadsForListV2([
      {
        id: "old-unsettled",
        createdAt: "2026-06-01T08:00:00.000Z",
        unsettledAt: "2026-06-01T13:00:00.000Z",
      },
      { id: "newest", createdAt: "2026-06-01T12:00:00.000Z" },
      { id: "middle", createdAt: "2026-06-01T10:00:00.000Z" },
    ]);
    expect(sorted.map((thread) => thread.id)).toEqual(["old-unsettled", "newest", "middle"]);
  });

  it("moves a chat up when its bot posts a message on its own", () => {
    const sorted = sortThreadsForListV2([
      makeThread({
        id: ThreadId.make("newest"),
        title: "Newest",
        createdAt: "2026-06-01T12:00:00.000Z",
      }),
      makeThread({
        id: ThreadId.make("checked-in"),
        title: "Checked in",
        createdAt: "2026-06-01T08:00:00.000Z",
        latestMessagePreview: {
          role: "assistant",
          text: "CI is green",
          createdAt: "2026-06-01T13:00:00.000Z",
        },
      }),
    ]);
    expect(sorted.map((thread) => thread.id)).toEqual(["checked-in", "newest"]);
  });
});

describe("buildThreadListV2Items", () => {
  it("treats settled, snoozed, and pinned chats as active, newest first", () => {
    const items = buildThreadListV2Items({
      threads: [
        makeThread({
          id: ThreadId.make("settled"),
          title: "Settled",
          createdAt: "2026-06-01T09:00:00.000Z",
          settledOverride: "settled",
          settledAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("snoozed"),
          title: "Snoozed",
          createdAt: "2026-06-01T11:00:00.000Z",
          snoozedUntil: "2099-01-01T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("pinned"),
          title: "Pinned",
          createdAt: "2026-06-01T08:00:00.000Z",
          pinnedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("newest"),
          title: "Newest",
          createdAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
    });

    expect(items.map((item) => item.thread.id)).toEqual(["newest", "snoozed", "settled", "pinned"]);
  });

  it("keeps project chats out when only bot and group chats are listed", () => {
    const threads = [
      makeThread({ id: ThreadId.make("bot"), title: "Bot", botId: BotId.make("bot-ada") }),
      makeThread({ id: ThreadId.make("group"), title: "Group", groupId: GroupId.make("group-1") }),
      makeThread({ id: ThreadId.make("project"), title: "Project chat" }),
    ];

    expect(
      buildThreadListV2Items({
        threads,
        environmentId: null,
        searchQuery: "",
        teammateChatsOnly: true,
      }).map((item) => item.thread.id),
    ).toEqual(["bot", "group"]);
    expect(
      buildThreadListV2Items({ threads, environmentId: null, searchQuery: "" }).map(
        (item) => item.thread.id,
      ),
    ).toEqual(["bot", "group", "project"]);
  });

  it("includes a thread matched by message content", () => {
    const thread = makeThread({
      id: ThreadId.make("content-match"),
      title: "Unrelated title",
    });
    const items = buildThreadListV2Items({
      threads: [thread],
      environmentId: null,
      searchQuery: "relay reconnect",
      matchedThreadKeys: new Set([
        threadSearchMatchKey({
          environmentId,
          threadId: thread.id,
        }),
      ]),
    });

    expect(items.map((item) => item.thread.id)).toEqual(["content-match"]);
  });

  it("finds chats by their bot or group name", () => {
    const otherEnvironmentId = EnvironmentId.make("environment-2");
    const participantNames = new Map([
      [threadListV2NameKey(environmentId, "bot", "bot-ada"), "Ada"],
      [threadListV2NameKey(environmentId, "group", "group-launch"), "Launch crew"],
      [threadListV2NameKey(otherEnvironmentId, "bot", "bot-ada"), "Someone else"],
    ]);
    const threads = [
      makeThread({
        id: ThreadId.make("ada-chat"),
        title: "Morning notes",
        botId: BotId.make("bot-ada"),
      }),
      makeThread({
        id: ThreadId.make("group-chat"),
        title: "Planning",
        groupId: GroupId.make("group-launch"),
      }),
      makeThread({ id: ThreadId.make("unrelated"), title: "Groceries" }),
    ];

    const byBot = buildThreadListV2Items({
      threads,
      environmentId: null,
      searchQuery: "ADA",
      participantNames,
    });
    const byGroup = buildThreadListV2Items({
      threads,
      environmentId: null,
      searchQuery: "launch",
      participantNames,
    });
    const otherEnvironmentName = buildThreadListV2Items({
      threads,
      environmentId: null,
      searchQuery: "someone",
      participantNames,
    });

    expect(byBot.map((item) => item.thread.id)).toEqual(["ada-chat"]);
    expect(byGroup.map((item) => item.thread.id)).toEqual(["group-chat"]);
    expect(otherEnvironmentName).toEqual([]);
  });

  it("scopes the flat list to one project", () => {
    const otherProjectId = ProjectId.make("project-2");
    const items = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("included"), title: "Included" }),
        makeThread({
          id: ThreadId.make("excluded"),
          projectId: otherProjectId,
          title: "Excluded",
        }),
      ],
      environmentId: null,
      projectRefs: [{ environmentId, projectId: ProjectId.make("project-1") }],
      searchQuery: "",
    });

    expect(items.map((item) => item.thread.id)).toEqual(["included"]);
  });

  it("scopes the flat list to every environment member of a logical project", () => {
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const items = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("local"), title: "Local" }),
        makeThread({
          environmentId: remoteEnvironmentId,
          id: ThreadId.make("remote"),
          title: "Remote",
        }),
      ],
      environmentId: null,
      projectRefs: [
        { environmentId, projectId: ProjectId.make("project-1") },
        { environmentId: remoteEnvironmentId, projectId: ProjectId.make("project-1") },
      ],
      searchQuery: "",
    });

    expect(items.map((item) => item.thread.id)).toEqual(["local", "remote"]);
  });
});

function makePendingTask(id: string): PendingNewTask {
  return {
    message: {
      environmentId,
      threadId: ThreadId.make(`thread-${id}`),
      messageId: MessageId.make(id),
      commandId: CommandId.make(`command-${id}`),
      text: id,
      attachments: [],
      createdAt: NOW,
      creation: {
        projectId: ProjectId.make("project-1"),
        workspaceMode: "worktree",
        branch: null,
        worktreePath: null,
      },
    },
    creation: {
      projectId: ProjectId.make("project-1"),
      workspaceMode: "worktree",
      branch: null,
      worktreePath: null,
    },
    title: id,
  };
}

describe("buildThreadListV2ListItems", () => {
  it("lists queued tasks after the chats, with one Pending divider", () => {
    const items = buildThreadListV2ListItems({
      items: buildThreadListV2Items({
        threads: [makeThread({ id: ThreadId.make("active"), title: "active" })],
        environmentId: null,
        searchQuery: "",
      }),
      pendingTasks: [makePendingTask("queued-1"), makePendingTask("queued-2")],
    });

    expect(
      items.map((item) =>
        item.type === "v2-pending" ? item.pendingTask.title : item.item.thread.id,
      ),
    ).toEqual(["active", "queued-1", "queued-2"]);
    expect(
      items.filter((item) => item.type === "v2-pending" && item.showPendingDivider),
    ).toHaveLength(1);
  });
});

describe("isTeammateChat", () => {
  it("is true for bot and group chats only", () => {
    expect(isTeammateChat({ botId: BotId.make("bot-ada"), groupId: null })).toBe(true);
    expect(isTeammateChat({ botId: null, groupId: GroupId.make("group-1") })).toBe(true);
    expect(isTeammateChat({ botId: null, groupId: null })).toBe(false);
  });
});

describe("sortThreadsForListV2 recency", () => {
  const shell = (id: string, createdAt: string, extra: Record<string, unknown> = {}) => ({
    id,
    createdAt,
    updatedAt: createdAt,
    latestTurn: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    ...extra,
  });

  it("puts the chat with the latest reply or message on top, like Messages", () => {
    const older = shell("older", "2026-10-16T09:00:00.000Z", {
      latestTurn: { completedAt: "2026-10-16T12:00:00.000Z" },
    });
    const newer = shell("newer", "2026-10-16T10:00:00.000Z");
    const messaged = shell("messaged", "2026-10-16T08:00:00.000Z", {
      latestUserMessageAt: "2026-10-16T11:00:00.000Z",
    });
    expect(
      sortThreadsForListV2([newer, messaged, older] as never).map((thread) => thread.id),
    ).toEqual(["older", "messaged", "newer"]);
  });
});
