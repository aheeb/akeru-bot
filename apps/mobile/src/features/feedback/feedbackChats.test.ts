import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import { BotId, EnvironmentId, GroupId, ProjectId, ThreadId } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { feedbackChats } from "./feedbackChats";

function chat(id: string, extra: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("environment-1"),
    projectId: ProjectId.make("akeru-bot"),
    id: ThreadId.make(id),
    title: id,
    createdAt: "2026-10-16T09:00:00.000Z",
    updatedAt: "2026-10-16T09:00:00.000Z",
    archivedAt: null,
    latestTurn: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    ...extra,
  } as EnvironmentThreadShell;
}

describe("feedbackChats", () => {
  it("lists unarchived chats without a bot or group, newest first", () => {
    const chats = feedbackChats([
      chat("older-feedback"),
      chat("bot", { botId: BotId.make("bot-ada") }),
      chat("group", { groupId: GroupId.make("group-1") }),
      chat("archived", { archivedAt: "2026-10-16T10:00:00.000Z" }),
      chat("newer-feedback", { createdAt: "2026-10-16T11:00:00.000Z" }),
    ]);

    expect(chats.map((thread) => thread.id)).toEqual(["newer-feedback", "older-feedback"]);
  });
});
