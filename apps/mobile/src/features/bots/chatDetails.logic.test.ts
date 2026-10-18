import { describe, expect, it } from "vite-plus/test";

import { BotId, GroupId, type OrchestrationBot, type OrchestrationGroup } from "@akeru/contracts";

import {
  botProfileDraft,
  botProfilePatch,
  canSaveBotProfile,
  groupCandidateBots,
  groupMemberToggle,
  groupRenameValue,
  isGroupLeadBot,
  rebaseUneditedValue,
} from "./chatDetails.logic";

const ADA = BotId.make("bot-ada");
const BEA = BotId.make("bot-bea");
const CY = BotId.make("bot-cy");
const DEE = BotId.make("bot-dee");

function makeBot(id: BotId, name: string, extra: Partial<OrchestrationBot> = {}): OrchestrationBot {
  return {
    id,
    name,
    title: "Assistant",
    label: null,
    description: null,
    disabledMcpServerIds: [],
    avatar: { kind: "blob", shape: "circle", color: "#FF4A5A" },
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

function makeGroup(botIds: ReadonlyArray<BotId>, bossBotId: BotId | null): OrchestrationGroup {
  return {
    id: GroupId.make("group-team"),
    name: "Team",
    bossBotId,
    members: botIds.map((botId) => ({
      kind: "bot" as const,
      botId,
      role: botId === bossBotId ? ("boss" as const) : ("specialist" as const),
    })),
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
}

describe("botProfilePatch", () => {
  const bot = makeBot(ADA, "Ada", { label: "Research", description: "Reads papers" });

  it("sends nothing for an untouched draft", () => {
    const draft = botProfileDraft(bot);
    expect(botProfilePatch(bot, draft)).toEqual({});
    expect(canSaveBotProfile(bot, draft)).toBe(false);
  });

  it("sends only the trimmed fields that changed", () => {
    const draft = { ...botProfileDraft(bot), name: "  Ada Lovelace ", description: "Reads papers" };
    expect(botProfilePatch(bot, draft)).toEqual({ name: "Ada Lovelace" });
    expect(canSaveBotProfile(bot, draft)).toBe(true);
  });

  it("clears a label or description left blank", () => {
    const draft = { ...botProfileDraft(bot), label: "  ", description: "" };
    expect(botProfilePatch(bot, draft)).toEqual({ label: null, description: null });
  });

  it("refuses to save an empty name", () => {
    const draft = { ...botProfileDraft(bot), name: " ", label: "Writing" };
    expect(botProfilePatch(bot, draft)).toEqual({ label: "Writing" });
    expect(canSaveBotProfile(bot, draft)).toBe(false);
  });

  it("treats the same blob in another letter case as unchanged", () => {
    const same = {
      ...botProfileDraft(bot),
      avatar: { kind: "blob" as const, shape: "circle" as const, color: "#ff4a5a" },
    };
    expect(botProfilePatch(bot, same)).toEqual({});
    const reshaped = {
      ...botProfileDraft(bot),
      avatar: { kind: "blob" as const, shape: "hex" as const, color: "#ff4a5a" },
    };
    expect(botProfilePatch(bot, reshaped)).toEqual({ avatar: reshaped.avatar });
  });

  it("replaces an image avatar with a picked blob", () => {
    const imageBot = makeBot(BEA, "Bea", {
      avatar: { kind: "image", assetPath: "data:image/png;base64,AA", dithered: false },
    });
    const avatar = { kind: "blob" as const, shape: "cloud" as const, color: "#2E8EFF" };
    expect(botProfilePatch(imageBot, { ...botProfileDraft(imageBot), avatar })).toEqual({
      avatar,
    });
  });
});

describe("rebaseUneditedValue", () => {
  it("follows a remote edit only while the field is untouched", () => {
    expect(rebaseUneditedValue("Ada", "Ada", "Ada L.")).toBe("Ada L.");
    expect(rebaseUneditedValue("Ada K.", "Ada", "Ada L.")).toBe("Ada K.");
  });
});

describe("groupRenameValue", () => {
  const group = makeGroup([ADA, BEA], ADA);

  it("offers a trimmed new name", () => {
    expect(groupRenameValue(group, "  Launch crew ")).toBe("Launch crew");
  });

  it("rejects blank and unchanged names", () => {
    expect(groupRenameValue(group, "   ")).toBeNull();
    expect(groupRenameValue(group, " Team ")).toBeNull();
  });
});

describe("groupMemberToggle", () => {
  const bots = [makeBot(ADA, "Ada"), makeBot(BEA, "Bea"), makeBot(CY, "Cy"), makeBot(DEE, "Dee")];

  it("adds a bot that is not a member", () => {
    expect(groupMemberToggle(makeGroup([ADA, BEA], ADA), bots, CY)).toEqual({ kind: "assign" });
  });

  it("keeps the lead in the group", () => {
    const group = makeGroup([ADA, BEA, CY], ADA);
    expect(isGroupLeadBot(group, ADA)).toBe(true);
    expect(groupMemberToggle(group, bots, ADA)).toEqual({ kind: "blocked-lead" });
  });

  it("keeps at least two active bots", () => {
    expect(groupMemberToggle(makeGroup([ADA, BEA], ADA), bots, BEA)).toEqual({
      kind: "blocked-minimum",
    });
  });

  it("does not count archived members toward the minimum", () => {
    const withArchived = [...bots.slice(0, 2), makeBot(CY, "Cy", { archivedAt: "2026-06-02" })];
    expect(groupMemberToggle(makeGroup([ADA, BEA, CY], ADA), withArchived, BEA)).toEqual({
      kind: "blocked-minimum",
    });
  });

  it("removes a specialist when two others remain", () => {
    expect(groupMemberToggle(makeGroup([ADA, BEA, CY], ADA), bots, CY)).toEqual({
      kind: "unassign",
    });
  });
});

describe("groupCandidateBots", () => {
  it("leaves archived bots out of the member list", () => {
    const bots = [makeBot(ADA, "Ada"), makeBot(BEA, "Bea", { archivedAt: "2026-06-02" })];
    expect(groupCandidateBots(bots).map((bot) => bot.id)).toEqual([ADA]);
  });
});
