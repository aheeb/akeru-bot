import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  BotId,
  GroupId,
  IsoDateTime,
  type OrchestrationBot,
  type OrchestrationCommand,
  type OrchestrationShellSnapshot,
  type OrchestrationThreadShell,
  PositiveInt,
  ProjectId,
  ProviderInstanceId,
  RoutineId,
  RoutineTimeZone,
  type Routine,
  ThreadId,
} from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";

import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import {
  ProjectionSnapshotQuery,
  type ProjectionSnapshotQueryShape,
} from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AkeruSettingsTools, make, rememberThreadTimezone } from "./AkeruSettingsTools.ts";
import { flattenObjectUnionJsonSchema } from "./AkeruToolJsonSchema.ts";

const now = IsoDateTime.make("2026-10-16T09:00:00.000Z");
const botId = BotId.make("bot-1");
const otherBotId = BotId.make("bot-2");
const groupId = GroupId.make("group-1");
const threadId = ThreadId.make("thread-1");

function bot(id: BotId, name: string): OrchestrationBot {
  return {
    id,
    name,
    title: "Bot",
    label: null,
    description: null,
    disabledMcpServerIds: [],
    avatar: { kind: "dither", seed: id },
    engine: null,
    sandbox: "local",
    runtimeMode: "approval-required",
    usageCap: null,
    imageProvider: null,
    voiceEnabled: false,
    channelBindings: [],
    groupId: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

const routine: Routine = {
  id: RoutineId.make("routine-1"),
  botId,
  targetThreadId: threadId,
  job: "Morning brief",
  procedure: "Summarize the inbox.",
  schedule: { kind: "daily", time: "08:00" },
  timezone: RoutineTimeZone.make("Europe/Zurich"),
  skillAssignmentIds: [],
  connectorDependencies: [],
  projectId: ProjectId.make("project-1"),
  sandbox: "local",
  approvalPolicy: "approval-required",
  delegateToBotId: null,
  procedureVersion: PositiveInt.make(1),
  approvalVersion: PositiveInt.make(1),
  enabled: true,
  lifecycle: "enabled",
  nextRunAt: null,
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
} as Routine;

function harness() {
  const commands: Array<OrchestrationCommand> = [];
  const thread = {
    id: threadId,
    projectId: ProjectId.make("project-1"),
    botId,
    groupId: null,
    respondingBotId: null,
    title: "Chat",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    latestTurn: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    session: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
  } as unknown as OrchestrationThreadShell;
  const snapshot: OrchestrationShellSnapshot = {
    snapshotSequence: 1,
    projects: [],
    bots: [bot(botId, "Nova"), bot(otherBotId, "Atlas")],
    groups: [
      {
        id: groupId,
        name: "Team",
        bossBotId: botId,
        members: [{ kind: "bot", botId, role: "boss" }],
        createdAt: now,
        updatedAt: now,
      },
    ],
    delegations: [],
    routines: [routine],
    threads: [],
    updatedAt: now,
  };
  const query = {
    getShellSnapshot: () => Effect.succeed(snapshot),
    getThreadShellById: () => Effect.succeed(Option.some(thread)),
  } as unknown as ProjectionSnapshotQueryShape;
  const layer = Layer.effect(AkeruSettingsTools, make).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(ProjectionSnapshotQuery, query),
        Layer.succeed(OrchestrationEngineService, {
          dispatch: (command) =>
            Effect.sync(() => {
              commands.push(command);
              return { sequence: commands.length };
            }),
          readEvents: () => Stream.empty,
          readThreadEvents: () => Stream.empty,
          getThreadReplayStats: () => Effect.die("unused"),
          streamDomainEvents: Stream.empty,
          subscribeDomainEvents: Effect.succeed(Stream.empty),
          latestSequence: Effect.succeed(0),
        }),
        ServerSettings.layerTest(),
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return { commands, layer };
}

const run = (toolId: Parameters<AkeruSettingsTools["Service"]["runTool"]>[0], input: unknown) =>
  Effect.gen(function* () {
    const tools = yield* AkeruSettingsTools;
    return yield* tools.runTool(toolId, input, { threadId });
  });

describe("AkeruSettingsTools", () => {
  it.effect("creates and updates bots through bot commands", () => {
    const test = harness();
    return Effect.gen(function* () {
      const created = yield* run("ManageBots", {
        action: "create",
        name: "Scout",
        runtimeMode: "auto",
        usageCapTokens: 50_000,
        voiceEnabled: true,
        engine: null,
      });
      expect(created).toMatchObject({ status: "created", name: "Scout" });
      yield* run("ManageBots", {
        action: "update",
        personalityTone: 20,
        description: "",
        disabledMcpServerIds: ["gmail"],
      });
      expect(test.commands).toEqual([
        expect.objectContaining({
          type: "bot.create",
          name: "Scout",
          title: "Bot",
          runtimeMode: "auto",
          usageCap: { unit: "tokens", limit: 50_000 },
          voiceEnabled: true,
          engine: null,
          groupId: null,
        }),
        expect.objectContaining({
          type: "bot.update",
          botId,
          personalityTone: 20,
          description: null,
          disabledMcpServerIds: ["gmail"],
        }),
      ]);
      expect(test.commands[1]).not.toHaveProperty("runtimeMode");
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("sets a bot's proactivity with the chat's timezone", () => {
    const test = harness();
    rememberThreadTimezone(String(threadId), "Europe/Zurich");
    return Effect.gen(function* () {
      yield* run("ManageBots", { action: "update", proactivity: "on" });
      expect(test.commands).toEqual([
        expect.objectContaining({
          type: "bot.update",
          botId,
          proactivity: { level: "on", timezone: "Europe/Zurich" },
        }),
      ]);
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("archives and deletes other bots but never the running one", () => {
    const test = harness();
    return Effect.gen(function* () {
      yield* run("ManageBots", { action: "archive", botId: otherBotId });
      yield* run("ManageBots", { action: "delete", botId: otherBotId });
      const refused = yield* run("ManageBots", { action: "delete", botId }).pipe(Effect.flip);
      expect(refused.message).toContain("can't delete myself");
      expect(test.commands.map((command) => command.type)).toEqual(["bot.archive", "bot.delete"]);
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("manages group members, boss, name, and deletion", () => {
    const test = harness();
    return Effect.gen(function* () {
      yield* run("ManageGroups", { action: "add-member", groupId, botId: otherBotId });
      yield* run("ManageGroups", { action: "set-boss", groupId, botId: otherBotId });
      yield* run("ManageGroups", { action: "remove-member", groupId, botId });
      yield* run("ManageGroups", { action: "rename", groupId, name: "Crew" });
      yield* run("ManageGroups", { action: "delete", groupId });
      expect(test.commands).toEqual([
        expect.objectContaining({
          type: "group.member.assign",
          botId: otherBotId,
          role: "specialist",
        }),
        expect.objectContaining({ type: "group.boss.set", bossBotId: otherBotId }),
        expect.objectContaining({ type: "group.member.unassign", botId }),
        expect.objectContaining({ type: "group.rename", name: "Crew" }),
        expect.objectContaining({ type: "group.delete", groupId }),
      ]);
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("pauses and resumes routines", () => {
    const test = harness();
    return Effect.gen(function* () {
      yield* run("ManageRoutines", { action: "pause", routineId: "routine-1" });
      yield* run("ManageRoutines", { action: "resume", routineId: "routine-1" });
      const missing = yield* run("ManageRoutines", {
        action: "pause",
        routineId: "nope",
      }).pipe(Effect.flip);
      expect(missing.message).toContain("no routine");
      expect(test.commands).toEqual([
        expect.objectContaining({ type: "routine.pause", routineId: "routine-1" }),
        expect.objectContaining({ type: "routine.enable", routineId: "routine-1" }),
      ]);
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("archives, pins, and renames chats", () => {
    const test = harness();
    return Effect.gen(function* () {
      yield* run("ManageChat", { action: "pin" });
      yield* run("ManageChat", { action: "rename", title: "Taxes 2026" });
      yield* run("ManageChat", { action: "archive" });
      expect(test.commands).toEqual([
        expect.objectContaining({ type: "thread.pin", threadId }),
        expect.objectContaining({ type: "thread.meta.update", title: "Taxes 2026" }),
        expect.objectContaining({ type: "thread.archive", threadId }),
      ]);
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("saves non-secret settings and keeps user-only settings with the user", () => {
    const test = harness();
    return Effect.gen(function* () {
      yield* run("ManageSettings", { action: "memory", sharedProjectMemory: "auto" });
      yield* run("ManageSettings", { action: "voice", provider: "openai", voice: "marin" });
      yield* run("ManageSettings", { action: "voice", transcriptionProvider: "xai" });
      const read = (yield* run("ManageSettings", { action: "read" })) as {
        readonly memory: { readonly sharedProjectMemory: string };
        readonly voice: { readonly provider: string; readonly voice: string };
      };
      expect(read.memory.sharedProjectMemory).toBe("auto");
      expect(read.voice).toMatchObject({
        provider: "openai",
        voice: "marin",
        transcriptionProvider: "xai",
      });
      const pairing = yield* run("ManageSettings", { action: "pairing" }).pipe(Effect.flip);
      const browser = yield* run("ManageSettings", { action: "agent-browser-access" }).pipe(
        Effect.flip,
      );
      expect(pairing.message).toContain("only the person");
      expect(browser.message).toContain("only the person");
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("posts a credential card with server-made fields and no values", () => {
    const test = harness();
    return Effect.gen(function* () {
      const tools = yield* AkeruSettingsTools;
      const shown = yield* tools.requestCredential(
        { target: "channel", provider: "telegram", explanation: "Get it from @BotFather." },
        { threadId },
      );
      expect(shown.status).toBe("shown");
      const post = test.commands[0];
      if (post?.type !== "thread.message.card.post") throw new Error("expected a card post");
      expect(post.card).toMatchObject({
        kind: "credential",
        body: "Get it from @BotFather.",
        credential: { kind: "channel", provider: "telegram", botId, projectId: "project-1" },
        fields: [{ id: "token", label: "Bot token", value: "", secret: true }],
      });
      const invalid = yield* tools
        .requestCredential({ target: "voice", provider: "nope" }, { threadId })
        .pipe(Effect.flip);
      expect(invalid.message).toContain("needs provider");
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("reports invalid input instead of guessing", () => {
    const test = harness();
    return Effect.gen(function* () {
      const error = yield* run("ManageBots", { action: "explode" }).pipe(Effect.flip);
      expect(error.message).toContain("Invalid ManageBots input");
      expect(test.commands).toEqual([]);
    }).pipe(Effect.provide(test.layer));
  });
});

describe("flattenObjectUnionJsonSchema", () => {
  it("merges action unions into one object with an action enum", () => {
    expect(
      flattenObjectUnionJsonSchema({
        anyOf: [
          {
            type: "object",
            properties: { action: { type: "string", enum: ["list"] } },
            required: ["action"],
          },
          {
            type: "object",
            properties: { action: { type: "string", enum: ["delete"] }, botId: { type: "string" } },
            required: ["action", "botId"],
          },
        ],
      }),
    ).toEqual({
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "delete"] },
        botId: { type: "string" },
      },
      required: ["action"],
      additionalProperties: false,
    });
  });
});
