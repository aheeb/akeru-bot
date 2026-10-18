import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import {
  BotId,
  EnvironmentId,
  GroupId,
  type OrchestrationBot,
  type OrchestrationGroup,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildMessageBotTargets, latestChatFor } from "./message-bot-targets";

const ENV = EnvironmentId.make("environment-local");
const OTHER_ENV = EnvironmentId.make("environment-remote");
const ADA = BotId.make("bot-ada");
const BEA = BotId.make("bot-bea");
const CY = BotId.make("bot-cy");
const TEAM = GroupId.make("group-team");

function makeBot(id: BotId, name: string, extra: Partial<OrchestrationBot> = {}): OrchestrationBot {
  return {
    id,
    name,
    title: "Assistant",
    label: null,
    description: null,
    disabledMcpServerIds: [],
    avatar: { kind: "blob", shape: "circle", color: "#ff8800" },
    engine: null,
    sandbox: null,
    runtimeMode: "full-access",
    usageCap: null,
    imageProvider: null,
    voiceEnabled: false,
    channelBindings: [],
    groupId: null,
    archivedAt: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...extra,
  };
}

function makeGroup(id: GroupId, name: string, bossBotId: BotId | null): OrchestrationGroup {
  return {
    id,
    name,
    bossBotId,
    members: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
}

function makeThread(
  id: string,
  updatedAt: string,
  extra: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId: ProjectId.make("project-1"),
    title: id,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    latestTurn: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    session: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...extra,
  };
}

describe("latestChatFor", () => {
  it("picks the bot's most recently updated top-level chat", () => {
    const threads = [
      makeThread("old", "2026-06-02T00:00:00.000Z", { botId: ADA }),
      makeThread("new", "2026-06-03T00:00:00.000Z", { botId: ADA }),
      makeThread("other-bot", "2026-06-04T00:00:00.000Z", { botId: BEA }),
    ];
    expect(latestChatFor(threads, ENV, { botId: ADA })?.id).toBe("new");
  });

  it("skips archived chats, delegated subthreads, group chats, and other environments", () => {
    const threads = [
      makeThread("kept", "2026-06-01T00:00:00.000Z", { botId: ADA }),
      makeThread("archived", "2026-06-05T00:00:00.000Z", {
        botId: ADA,
        archivedAt: "2026-06-06T00:00:00.000Z",
      }),
      makeThread("delegated", "2026-06-05T00:00:00.000Z", {
        botId: ADA,
        parentThreadId: ThreadId.make("kept"),
      }),
      makeThread("group", "2026-06-05T00:00:00.000Z", { botId: ADA, groupId: TEAM }),
      makeThread("remote", "2026-06-05T00:00:00.000Z", { botId: ADA, environmentId: OTHER_ENV }),
    ];
    expect(latestChatFor(threads, ENV, { botId: ADA })?.id).toBe("kept");
    expect(latestChatFor(threads, ENV, { groupId: TEAM })?.id).toBe("group");
  });

  it("returns null for a bot without chats, such as one created on web", () => {
    expect(latestChatFor([], ENV, { botId: ADA })).toBeNull();
  });
});

describe("buildMessageBotTargets", () => {
  it("orders by latest activity, then bots without chats by name, and hides archived bots", () => {
    const { bots, groups } = buildMessageBotTargets(
      [
        {
          environmentId: ENV,
          bots: [
            makeBot(CY, "Cy"),
            makeBot(ADA, "Ada", { runtimeMode: "approval-required" }),
            makeBot(BEA, "Bea"),
            makeBot(BotId.make("bot-gone"), "Gone", { archivedAt: "2026-06-02T00:00:00.000Z" }),
          ],
          groups: [makeGroup(TEAM, "Team", ADA)],
        },
      ],
      [
        makeThread("bea-chat", "2026-06-03T00:00:00.000Z", {
          botId: BEA,
          latestMessagePreview: { role: "assistant", text: "  Done.\n\nAnything else? " },
        }),
        makeThread("team-chat", "2026-06-02T00:00:00.000Z", { botId: ADA, groupId: TEAM }),
      ],
    );

    expect(bots.map((target) => target.name)).toEqual(["Bea", "Ada", "Cy"]);
    expect(bots[0]?.latestChat).toEqual({
      threadId: "bea-chat",
      activityAt: "2026-06-03T00:00:00.000Z",
      preview: "Done. Anything else?",
    });
    expect(bots[1]?.latestChat).toBeNull();
    expect(groups).toEqual([
      expect.objectContaining({
        kind: "group",
        name: "Team",
        owner: { groupId: TEAM },
        runtimeMode: "approval-required",
        avatar: null,
        latestChat: expect.objectContaining({ threadId: "team-chat" }),
      }),
    ]);
  });

  it("keys targets by environment so the same bot id in two environments stays distinct", () => {
    const { bots } = buildMessageBotTargets(
      [
        { environmentId: ENV, bots: [makeBot(ADA, "Ada")], groups: [] },
        { environmentId: OTHER_ENV, bots: [makeBot(ADA, "Ada")], groups: [] },
      ],
      [],
    );
    expect(new Set(bots.map((target) => target.key)).size).toBe(2);
  });
});
