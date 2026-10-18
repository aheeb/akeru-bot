import type { ToolsInput } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import {
  AKERU_SETTINGS_TOOL_IDS,
  type AkeruConnectAppInput,
  type AkeruCreateRoutineInput,
  type AkeruManageBotsInput,
  type AkeruManageChannelsInput,
  type AkeruManageChatInput,
  type AkeruManageGroupsInput,
  type AkeruManageRoutinesInput,
  type AkeruManageSettingsInput,
  AkeruSettingsToolInputSchemas,
  type AkeruSettingsToolId,
  BotId,
  botProactivity,
  isQuietRunThreadId,
  type ChatCard,
  ChannelConnectionId,
  CommandId,
  type GroupId,
  MessageId,
  type OrchestrationCommand,
  type OrchestrationShellSnapshot,
  ProjectId,
  RoutineId,
  RoutineRunId,
  type ServerSettingsPatch,
  type ThreadId,
  type TurnId,
  akeruUserOnlySettingReason,
  chatCardFallbackText,
} from "@akeru/contracts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { z } from "zod";

import { ChannelRuntime } from "../channels/ChannelRuntime.ts";
import { ComposioService } from "../composio/ComposioService.ts";
import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { RoutineRepository } from "../routines/Repository.ts";
import { RoutineRuntime } from "../routines/Runtime.ts";
import {
  RoutineDraftDispatcher,
  type AkeruRoutineStatus,
  type RoutineDraftDispatcherShape,
} from "../routines/RoutineDraftDispatcher.ts";
import { QuietRuns } from "../routines/QuietRuns.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { BotUsageLedger } from "../usage/BotUsageLedger.ts";
import type { AkeruCatalogToolHandler } from "./AkeruCatalogToolHandlers.ts";
import { akeruToolJsonSchema } from "./AkeruToolJsonSchema.ts";
import {
  AKERU_REQUEST_CREDENTIAL_TOOL_DESCRIPTION,
  AKERU_REQUEST_CREDENTIAL_TOOL_NAME,
  AkeruRequestCredentialInput,
  credentialRequestCard,
  resolveCredentialTarget,
} from "./AkeruCredentialRequest.ts";
import { postCardRevision } from "./cardReplacement.ts";

/**
 * What a bot can do from Settings and bot settings, as tool handlers shared by
 * the Mastra catalog (Codex and Kimi bots) and the Akeru MCP server (Claude,
 * Grok, and OpenCode bots). Every action goes through the same command or
 * service a client uses. Approval is decided by the caller from
 * `akeruSettingsToolApprovalClass`; handlers assume it was granted.
 */

export interface AkeruSettingsToolContext {
  readonly threadId: ThreadId;
  /** The bot running the turn. Read from the chat when absent. */
  readonly botId?: BotId | null | undefined;
  readonly turnId?: TurnId | undefined;
}

export class AkeruSettingsToolError extends Schema.TaggedErrorClass<AkeruSettingsToolError>()(
  "AkeruSettingsToolError",
  { message: Schema.String },
) {}

const toolError = (message: string) => new AkeruSettingsToolError({ message });

export interface AkeruSettingsToolsShape {
  readonly runTool: (
    toolId: AkeruSettingsToolId,
    input: unknown,
    context: AkeruSettingsToolContext,
  ) => Effect.Effect<unknown, AkeruSettingsToolError>;
  readonly requestCredential: (
    input: unknown,
    context: AkeruSettingsToolContext,
  ) => Effect.Effect<
    { readonly status: "shown"; readonly cardId: string; readonly note: string },
    AkeruSettingsToolError
  >;
  /** Posts a card into the chat; `replacesCardId` closes the bot's earlier unanswered card. */
  readonly postCard: (
    context: AkeruSettingsToolContext,
    card: ChatCard,
    replacesCardId?: string,
  ) => Effect.Effect<
    { readonly status: "shown"; readonly cardId: string; readonly replaced: boolean },
    AkeruSettingsToolError
  >;
  /** The action id a card was answered with, or null while it is open. */
  readonly readCardAnswer: (
    threadId: ThreadId,
    messageId: MessageId,
  ) => Effect.Effect<string | null, AkeruSettingsToolError>;
  /** Routine tools for bots outside Mastra; the caller owns the user's confirmation. */
  readonly routines: {
    readonly list: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<AkeruRoutineStatus>, AkeruSettingsToolError>;
    readonly create: (
      threadId: ThreadId,
      input: AkeruCreateRoutineInput,
    ) => Effect.Effect<unknown, AkeruSettingsToolError>;
    readonly update: (
      threadId: ThreadId,
      routineId: string,
      input: AkeruCreateRoutineInput,
    ) => Effect.Effect<unknown, AkeruSettingsToolError>;
    readonly delete: (
      threadId: ThreadId,
      routineIds: ReadonlyArray<string>,
    ) => Effect.Effect<unknown, AkeruSettingsToolError>;
  };
}

export class AkeruSettingsTools extends Context.Service<
  AkeruSettingsTools,
  AkeruSettingsToolsShape
>()("akeru-bot/provider/AkeruSettingsTools") {}

const decoders = Object.fromEntries(
  Object.entries(AkeruSettingsToolInputSchemas).map(([toolId, schema]) => [
    toolId,
    Schema.decodeUnknownEffect(schema as Schema.Codec<unknown>),
  ]),
) as Record<AkeruSettingsToolId, (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>>;
const decodeCredentialInput = Schema.decodeUnknownEffect(AkeruRequestCredentialInput);

/** Strict providers send null for absent optional fields. */
const withoutNulls = (input: unknown): unknown =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null))
    : input;

/** Drops absent optional fields so a settings patch carries only what the bot set. */
const defined = <T extends Record<string, unknown>>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

const errorText = (cause: unknown, fallback: string) =>
  typeof cause === "object" && cause !== null && "message" in cause && cause.message
    ? String(cause.message)
    : fallback;

export const make = Effect.gen(function* () {
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const settings = yield* ServerSettingsService;
  const crypto = yield* Crypto.Crypto;
  const messages = yield* Effect.serviceOption(ProjectionThreadMessageRepository);
  const routineRepository = yield* Effect.serviceOption(RoutineRepository);
  const routineRuntime = yield* Effect.serviceOption(RoutineRuntime);
  const channels = yield* Effect.serviceOption(ChannelRuntime);
  const composio = yield* Effect.serviceOption(ComposioService);
  const usageLedger = yield* Effect.serviceOption(BotUsageLedger);
  const routineDrafts = yield* Effect.serviceOption(RoutineDraftDispatcher);
  const quietRuns = yield* Effect.serviceOption(QuietRuns);

  const id = crypto.randomUUIDv4.pipe(Effect.orDie);
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const commandId = (tool: string) =>
    id.pipe(Effect.map((uuid) => CommandId.make(`akeru-settings:${tool}:${uuid}`)));
  const dispatch = (command: OrchestrationCommand) =>
    engine
      .dispatch(command)
      .pipe(Effect.mapError((cause) => toolError(errorText(cause, "That change was refused."))));
  const shell = snapshots
    .getShellSnapshot()
    .pipe(Effect.mapError(() => toolError("Akeru could not read its state. Try again.")));

  /** The chat's bot and project, so actions default to "this bot" and "this chat". */
  const threadContext = Effect.fn("AkeruSettingsTools.threadContext")(function* (
    context: AkeruSettingsToolContext,
  ) {
    const thread = Option.getOrUndefined(
      yield* snapshots
        .getThreadShellById(context.threadId)
        .pipe(Effect.mapError(() => toolError("This chat could not be read."))),
    );
    if (!thread) return yield* toolError("This chat is no longer available.");
    return {
      thread,
      botId: context.botId ?? thread.respondingBotId ?? thread.botId ?? null,
    };
  });

  const requireBot = (snapshot: OrchestrationShellSnapshot, botId: BotId | null | undefined) => {
    const bot = botId ? snapshot.bots.find((candidate) => candidate.id === botId) : undefined;
    return bot ? Effect.succeed(bot) : Effect.fail(toolError(`There is no bot with id ${botId}.`));
  };
  const requireGroup = (snapshot: OrchestrationShellSnapshot, groupId: GroupId) => {
    const group = snapshot.groups.find((candidate) => candidate.id === groupId);
    return group
      ? Effect.succeed(group)
      : Effect.fail(toolError(`There is no group with id ${groupId}.`));
  };

  const manageBots = Effect.fn("AkeruSettingsTools.manageBots")(function* (
    input: AkeruManageBotsInput,
    context: AkeruSettingsToolContext,
  ) {
    const { botId: currentBotId, thread } = yield* threadContext(context);
    const snapshot = yield* shell;
    switch (input.action) {
      case "list":
        return {
          you: currentBotId,
          bots: snapshot.bots.map((bot) => ({
            id: bot.id,
            name: bot.name,
            title: bot.title,
            archived: bot.archivedAt !== null,
            engine: bot.engine,
            sandbox: bot.sandbox,
            runtimeMode: bot.runtimeMode,
            voiceEnabled: bot.voiceEnabled,
            proactivity: botProactivity(bot).level,
            usageCapTokens: bot.usageCap?.limit ?? null,
            groupId: bot.groupId,
            disabledMcpServerIds: bot.disabledMcpServerIds,
            channels: bot.channelBindings.map((binding) => ({
              provider: binding.provider,
              status: binding.status,
            })),
          })),
          connectors: (snapshot.mcpServers ?? []).map((server) => ({
            id: server.id,
            name: server.name,
            enabled: server.enabled,
          })),
        };
      case "create": {
        if (
          snapshot.bots.some(
            (bot) => bot.archivedAt === null && bot.name.toLowerCase() === input.name.toLowerCase(),
          )
        ) {
          return yield* toolError(`A bot named ${input.name} already exists.`);
        }
        const botId = BotId.make(`bot-${yield* id}`);
        yield* dispatch({
          type: "bot.create",
          commandId: yield* commandId("bot-create"),
          botId,
          name: input.name,
          title: input.title ?? "Bot",
          label: null,
          description: input.description?.trim() || null,
          avatar: input.avatar ?? { kind: "dither", seed: String(botId) },
          engine: input.engine ?? null,
          sandbox: input.sandbox ?? null,
          ...(input.runtimeMode ? { runtimeMode: input.runtimeMode } : {}),
          usageCap: input.usageCapTokens ? { unit: "tokens", limit: input.usageCapTokens } : null,
          imageProvider: input.imageProvider ?? null,
          ...(input.personalityTone !== undefined
            ? { personalityTone: input.personalityTone }
            : {}),
          voiceEnabled: input.voiceEnabled ?? false,
          groupId: input.groupId ?? thread.groupId ?? null,
          createdAt: yield* nowIso,
        });
        return { status: "created", botId, name: input.name };
      }
      case "update": {
        const bot = yield* requireBot(snapshot, input.botId ?? currentBotId);
        yield* dispatch({
          type: "bot.update",
          commandId: yield* commandId("bot-update"),
          botId: bot.id,
          ...(input.name ? { name: input.name } : {}),
          ...(input.title ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: input.description.trim() || null }
            : {}),
          ...(input.avatar ? { avatar: input.avatar } : {}),
          ...(input.engine ? { engine: input.engine } : {}),
          ...(input.sandbox ? { sandbox: input.sandbox } : {}),
          ...(input.runtimeMode ? { runtimeMode: input.runtimeMode } : {}),
          ...(input.personalityTone !== undefined
            ? { personalityTone: input.personalityTone }
            : {}),
          ...(input.voiceEnabled !== undefined ? { voiceEnabled: input.voiceEnabled } : {}),
          ...(input.usageCapTokens !== undefined
            ? {
                usageCap:
                  input.usageCapTokens > 0 ? { unit: "tokens", limit: input.usageCapTokens } : null,
              }
            : {}),
          ...(input.imageProvider ? { imageProvider: input.imageProvider } : {}),
          ...(input.disabledMcpServerIds
            ? { disabledMcpServerIds: input.disabledMcpServerIds }
            : {}),
          // Check-ins follow the person's day, so the level carries their timezone.
          ...(input.proactivity
            ? {
                proactivity: {
                  level: input.proactivity,
                  timezone: threadTimezone(context.threadId),
                },
              }
            : {}),
        });
        return { status: "updated", botId: bot.id, name: input.name ?? bot.name };
      }
      case "archive":
      case "restore":
      case "delete": {
        const bot = yield* requireBot(snapshot, input.botId);
        if (input.action !== "restore" && bot.id === currentBotId) {
          return yield* toolError(
            `I can't ${input.action} myself while I'm running. Ask another bot to do it.`,
          );
        }
        yield* dispatch({
          type:
            input.action === "archive"
              ? "bot.archive"
              : input.action === "restore"
                ? "bot.restore"
                : "bot.delete",
          commandId: yield* commandId(`bot-${input.action}`),
          botId: bot.id,
        });
        const done = { archive: "archived", restore: "restored", delete: "deleted" } as const;
        return { status: done[input.action], botId: bot.id, name: bot.name };
      }
      case "usage": {
        const bot = yield* requireBot(snapshot, input.botId ?? currentBotId);
        if (Option.isNone(usageLedger)) return yield* toolError("Usage is not recorded here.");
        const summary = yield* usageLedger.value
          .summarize(bot.id)
          .pipe(Effect.mapError(() => toolError("Akeru could not read this bot's usage.")));
        return { botId: bot.id, name: bot.name, usage: summary };
      }
    }
  });

  const manageGroups = Effect.fn("AkeruSettingsTools.manageGroups")(function* (
    input: AkeruManageGroupsInput,
  ) {
    const snapshot = yield* shell;
    if (input.action === "list") {
      const names = new Map(snapshot.bots.map((bot) => [bot.id, bot.name] as const));
      return {
        groups: snapshot.groups.map((group) => ({
          id: group.id,
          name: group.name,
          bossBotId: group.bossBotId,
          bots: group.members.flatMap((member) =>
            member.kind === "bot"
              ? [{ botId: member.botId, name: names.get(member.botId) ?? null, role: member.role }]
              : [],
          ),
        })),
      };
    }
    const group = yield* requireGroup(snapshot, input.groupId);
    const createdAt = yield* nowIso;
    switch (input.action) {
      case "add-member":
        yield* requireBot(snapshot, input.botId);
        yield* dispatch({
          type: "group.member.assign",
          commandId: yield* commandId("group-add"),
          groupId: group.id,
          botId: input.botId,
          role: "specialist",
        });
        return { status: "added", groupId: group.id, botId: input.botId };
      case "remove-member":
        yield* dispatch({
          type: "group.member.unassign",
          commandId: yield* commandId("group-remove"),
          groupId: group.id,
          botId: input.botId,
        });
        return { status: "removed", groupId: group.id, botId: input.botId };
      case "set-boss":
        yield* requireBot(snapshot, input.botId);
        yield* dispatch({
          type: "group.boss.set",
          commandId: yield* commandId("group-boss"),
          groupId: group.id,
          bossBotId: input.botId,
        });
        return { status: "boss-set", groupId: group.id, botId: input.botId };
      case "rename":
        yield* dispatch({
          type: "group.rename",
          commandId: yield* commandId("group-rename"),
          groupId: group.id,
          name: input.name,
        });
        return { status: "renamed", groupId: group.id, name: input.name, at: createdAt };
      case "delete":
        yield* dispatch({
          type: "group.delete",
          commandId: yield* commandId("group-delete"),
          groupId: group.id,
        });
        return { status: "deleted", groupId: group.id, name: group.name };
    }
  });

  const manageRoutines = Effect.fn("AkeruSettingsTools.manageRoutines")(function* (
    input: AkeruManageRoutinesInput,
  ) {
    const snapshot = yield* shell;
    const routine = (snapshot.routines ?? []).find(
      (candidate) => candidate.id === input.routineId && candidate.deletedAt === null,
    );
    if (!routine) return yield* toolError(`There is no routine with id ${input.routineId}.`);
    const createdAt = yield* nowIso;
    switch (input.action) {
      case "list-runs": {
        if (Option.isNone(routineRepository))
          return yield* toolError("Routine runs are unavailable.");
        const runs = yield* routineRepository.value
          .listRuns(routine.id)
          .pipe(Effect.mapError(() => toolError("Akeru could not read this routine's runs.")));
        return {
          routineId: routine.id,
          name: routine.job,
          runs: runs.slice(0, 20).map((run) => ({
            id: run.id,
            trigger: run.trigger,
            status: run.status,
            startedAt: run.startedAt,
            completedAt: run.completedAt,
            result: run.result,
            failure: run.failure,
            chatId: run.threadRef,
          })),
        };
      }
      case "pause":
        yield* dispatch({
          type: "routine.pause",
          commandId: yield* commandId("routine-pause"),
          routineId: routine.id,
          reason: "Paused by a bot at the user's request.",
          createdAt,
        });
        return { status: "paused", routineId: routine.id, name: routine.job };
      case "resume":
        yield* dispatch({
          type: "routine.enable",
          commandId: yield* commandId("routine-resume"),
          routineId: routine.id,
          createdAt,
        });
        return { status: "resumed", routineId: routine.id, name: routine.job };
      case "run-now": {
        if (Option.isNone(routineRuntime)) return yield* toolError("Routines cannot run here.");
        const runtime = routineRuntime.value;
        const canRun = yield* runtime
          .canRunNow(routine.id)
          .pipe(Effect.mapError(() => toolError("Akeru could not check this routine.")));
        if (!canRun) return yield* toolError(`${routine.job} cannot run right now.`);
        const runId = RoutineRunId.make(`run-${yield* id}`);
        yield* dispatch({
          type: "routine.run",
          commandId: yield* commandId("routine-run"),
          routineId: routine.id,
          runId,
          trigger: "manual",
          createdAt,
        });
        const run = yield* runtime
          .runNow(routine.id, runId, "manual")
          .pipe(Effect.mapError(() => toolError("The routine run did not start.")));
        if (run === null) return yield* toolError("The routine run did not start.");
        return { status: "started", routineId: routine.id, name: routine.job, runId };
      }
    }
  });

  const manageChannels = Effect.fn("AkeruSettingsTools.manageChannels")(function* (
    input: AkeruManageChannelsInput,
    context: AkeruSettingsToolContext,
  ) {
    const current = yield* settings.getSettings.pipe(
      Effect.mapError(() => toolError("Akeru could not read its settings.")),
    );
    const snapshot = yield* shell;
    if (input.action === "list") {
      return {
        connections: current.channelConnections.map((connection) => ({
          id: connection.id,
          provider: connection.provider,
          name: connection.name,
          account: connection.externalIdentity ?? null,
        })),
        bots: snapshot.bots
          .filter((bot) => bot.archivedAt === null && bot.channelBindings.length > 0)
          .map((bot) => ({
            botId: bot.id,
            name: bot.name,
            channels: bot.channelBindings.map((binding) => ({
              provider: binding.provider,
              status: binding.status,
              connectionId: binding.connectionId ?? null,
              account: binding.externalIdentity,
            })),
          })),
      };
    }
    if (Option.isNone(channels)) return yield* toolError("Channels are not available here.");
    const runtime = channels.value;
    const { botId: currentBotId, thread } = yield* threadContext(context);
    const bot = yield* requireBot(snapshot, input.botId ?? currentBotId);
    const run = (effect: Effect.Effect<number, unknown>) =>
      effect.pipe(
        Effect.mapError((cause) => toolError(errorText(cause, "The channel change failed."))),
      );
    if (input.action === "attach") {
      const connection = current.channelConnections.find(
        (candidate) => candidate.id === input.connectionId,
      );
      if (!connection)
        return yield* toolError(`There is no saved connection ${input.connectionId}.`);
      const projectId = ProjectId.make(input.projectId ?? thread.projectId);
      yield* run(
        runtime.attach(
          bot.id,
          ChannelConnectionId.make(connection.id),
          projectId,
          connection.provider,
        ),
      );
      return { status: "attached", botId: bot.id, provider: connection.provider };
    }
    const action = input.action;
    yield* run(
      action === "detach"
        ? runtime.detach(bot.id, input.provider)
        : action === "disconnect"
          ? runtime.disconnect(bot.id, input.provider)
          : runtime.reconnect(bot.id, input.provider),
    );
    const done = { detach: "detached", disconnect: "disconnected", reconnect: "reconnected" };
    return { status: done[action], botId: bot.id, provider: input.provider };
  });

  const postCard: AkeruSettingsToolsShape["postCard"] = (context, card, replacesCardId) =>
    Effect.gen(function* () {
      // A quiet run's card goes to its chat as the bot, outside any turn, once per run.
      if (isQuietRunThreadId(context.threadId) && Option.isSome(quietRuns)) {
        const claim = yield* quietRuns.value
          .claimSpeech(context.threadId, "card")
          .pipe(Effect.mapError((error) => toolError(error.message)));
        yield* dispatch({
          type: "thread.message.card.post",
          commandId: CommandId.make(`server:card:${claim.messageId}`),
          threadId: claim.targetThreadId,
          messageId: claim.messageId,
          text: chatCardFallbackText(card),
          card,
          respondingBotId: claim.botId,
          createdAt: yield* nowIso,
        });
        return { status: "shown" as const, cardId: claim.messageId, replaced: false };
      }
      const { thread } = yield* threadContext(context);
      // Bots outside Mastra post from their running turn, which only the chat knows.
      const turnId =
        context.turnId ??
        (thread.latestTurn?.state === "running" ? thread.latestTurn.turnId : undefined);
      const messageId = MessageId.make(`card-${yield* id}`);
      const replaced = yield* postCardRevision({
        messages: Option.getOrUndefined(messages),
        dispatch,
        command: {
          type: "thread.message.card.post",
          commandId: CommandId.make(`server:card:${messageId}`),
          threadId: context.threadId,
          messageId,
          text: chatCardFallbackText(card),
          card,
          ...(turnId ? { turnId } : {}),
          // Without an explicit bot the decider attributes the card to the chat's responder.
          ...(context.botId ? { respondingBotId: context.botId } : {}),
          createdAt: yield* nowIso,
        },
        replacesCardId: replacesCardId === undefined ? undefined : MessageId.make(replacesCardId),
      });
      return { status: "shown" as const, cardId: messageId, replaced };
    });

  const connectApp = Effect.fn("AkeruSettingsTools.connectApp")(function* (
    input: AkeruConnectAppInput,
    context: AkeruSettingsToolContext,
  ) {
    if (Option.isNone(composio)) return yield* toolError("App connections are not available here.");
    const status = yield* composio.value.getStatus.pipe(
      Effect.mapError(() => toolError("Akeru could not reach Composio.")),
    );
    if (!status.configured) {
      return yield* toolError(
        'Composio is not set up yet. Ask for its key with akeru_request_credential target "composio", then call ConnectApp again.',
      );
    }
    const authorization = yield* composio.value
      .authorize({ toolkitSlug: input.app, ...(input.alias ? { alias: input.alias } : {}) })
      .pipe(
        Effect.mapError((cause) => toolError(errorText(cause, "Composio refused the request."))),
      );
    const appName = input.app.charAt(0).toUpperCase() + input.app.slice(1);
    const card = yield* postCard(context, {
      kind: "note",
      title: `Connect ${appName}`.slice(0, 80),
      body: `Tap Connect to sign in to ${appName} and allow access. The bot never sees your password.`,
      fields: [],
      actions: [
        {
          id: "connect",
          label: `Connect ${appName}`.slice(0, 80),
          style: "primary",
          url: authorization.redirectUrl,
        },
      ],
    });
    return {
      status: "link-posted",
      cardId: card.cardId,
      connectionId: authorization.connectionId,
      note: `A Connect ${appName} card with the sign-in link is in the chat. Tell the user in one sentence to tap it; do not paste the link or send them to Settings. When they say they are done, check with SearchPlugins or GetPlugin.`,
    };
  });

  const manageSettings = Effect.fn("AkeruSettingsTools.manageSettings")(function* (
    input: AkeruManageSettingsInput,
  ) {
    const update = (patch: ServerSettingsPatch) =>
      settings
        .updateSettings(patch)
        .pipe(Effect.mapError(() => toolError("Akeru could not save that setting.")));
    switch (input.action) {
      case "read": {
        const current = yield* settings.getSettings.pipe(
          Effect.mapError(() => toolError("Akeru could not read its settings.")),
        );
        return {
          voice: current.voice,
          imageGeneration: current.imageGeneration,
          memory: current.memory,
          browserbase: {
            enabled: current.browserProvider.enabled,
            keySaved:
              current.browserProvider.browserbaseApiKeyRedacted === true ||
              current.browserProvider.browserbaseApiKey.length > 0,
          },
          sandbox: {
            defaultProvider: current.sandbox.defaultProvider,
            providersWithKeys: Object.entries(current.sandbox.providers)
              .filter(([, connection]) => connection.environment.length > 0)
              .map(([provider]) => provider),
          },
          agentBrowserAccess: current.enableAgentBrowserAccess,
        };
      }
      case "voice": {
        const { action: _action, synthesisVoice, ...voice } = input;
        const current = yield* settings.getSettings.pipe(
          Effect.mapError(() => toolError("Akeru could not read its settings.")),
        );
        const synthesisProvider = voice.synthesisProvider ?? current.voice.synthesisProvider;
        if (synthesisVoice && !synthesisProvider) {
          return yield* toolError("Pick a synthesisProvider before choosing its voice.");
        }
        yield* update({
          voice: {
            ...defined(voice),
            ...(synthesisVoice && synthesisProvider
              ? {
                  synthesisVoices: {
                    ...current.voice.synthesisVoices,
                    [synthesisProvider]: synthesisVoice,
                  },
                }
              : {}),
          },
        });
        return { status: "saved", section: "voice" };
      }
      case "image-generation": {
        const { action: _action, ...imageGeneration } = input;
        yield* update({ imageGeneration: defined(imageGeneration) });
        return { status: "saved", section: "image-generation" };
      }
      case "memory": {
        const { action: _action, ...memory } = input;
        yield* update({ memory: defined(memory) });
        return { status: "saved", section: "memory" };
      }
      default:
        return yield* toolError(`${akeruUserOnlySettingReason(input.action)} Tell the user this.`);
    }
  });

  const manageChat = Effect.fn("AkeruSettingsTools.manageChat")(function* (
    input: AkeruManageChatInput,
    context: AkeruSettingsToolContext,
  ) {
    const threadId = input.threadId ?? context.threadId;
    const base = { commandId: yield* commandId(`chat-${input.action}`), threadId };
    switch (input.action) {
      case "archive":
        yield* dispatch({ type: "thread.archive", ...base });
        break;
      case "unarchive":
        yield* dispatch({ type: "thread.unarchive", ...base });
        break;
      case "pin":
        yield* dispatch({ type: "thread.pin", ...base });
        break;
      case "unpin":
        yield* dispatch({ type: "thread.unpin", ...base });
        break;
      case "rename":
        if (!input.title) return yield* toolError("rename needs title.");
        yield* dispatch({ type: "thread.meta.update", ...base, title: input.title });
        break;
    }
    return { status: "done", action: input.action, threadId };
  });

  const runTool: AkeruSettingsToolsShape["runTool"] = (toolId, rawInput, context) =>
    Effect.gen(function* () {
      const input = yield* decoders[toolId](withoutNulls(rawInput)).pipe(
        Effect.mapError((cause) => toolError(`Invalid ${toolId} input: ${cause.message}`)),
      );
      switch (toolId) {
        case "ManageBots":
          return yield* manageBots(input as AkeruManageBotsInput, context);
        case "ManageGroups":
          return yield* manageGroups(input as AkeruManageGroupsInput);
        case "ManageRoutines":
          return yield* manageRoutines(input as AkeruManageRoutinesInput);
        case "ManageChannels":
          return yield* manageChannels(input as AkeruManageChannelsInput, context);
        case "ConnectApp":
          return yield* connectApp(input as AkeruConnectAppInput, context);
        case "ManageSettings":
          return yield* manageSettings(input as AkeruManageSettingsInput);
        case "ManageChat":
          return yield* manageChat(input as AkeruManageChatInput, context);
      }
    });

  const requestCredential: AkeruSettingsToolsShape["requestCredential"] = (rawInput, context) =>
    Effect.gen(function* () {
      const input = yield* decodeCredentialInput(withoutNulls(rawInput)).pipe(
        Effect.mapError((cause) => toolError(`Invalid credential request: ${cause.message}`)),
      );
      const { thread, botId } = yield* threadContext(context);
      const resolved = resolveCredentialTarget(input, { botId, projectId: thread.projectId });
      if ("error" in resolved) return yield* toolError(resolved.error);
      const card = credentialRequestCard({
        target: resolved.target,
        title: input.title,
        explanation: input.explanation,
        presets: input.mailbox,
      });
      const posted = yield* postCard(context, card, input.replacesCardId);
      return {
        status: "shown" as const,
        cardId: posted.cardId,
        note: "The secure card is in the chat. End your turn now with one short sentence. You will get a message when the user saves it.",
      };
    });

  const readCardAnswer: AkeruSettingsToolsShape["readCardAnswer"] = (threadId, messageId) =>
    Option.isNone(messages)
      ? Effect.fail(toolError("Cards are not available here."))
      : messages.value.getByMessageId({ messageId }).pipe(
          Effect.mapError(() => toolError("Akeru could not read that card.")),
          Effect.map((row) =>
            Option.isSome(row) && row.value.threadId === threadId
              ? (row.value.cardResponse?.actionId ?? null)
              : null,
          ),
        );

  const drafts = (): Effect.Effect<RoutineDraftDispatcherShape, AkeruSettingsToolError> =>
    Option.isSome(routineDrafts)
      ? Effect.succeed(routineDrafts.value)
      : Effect.fail(toolError("Routines are not available here."));
  const routineFailure = (cause: unknown) =>
    toolError(errorText(cause, "The routine change failed."));
  const routines: AkeruSettingsToolsShape["routines"] = {
    list: (threadId) =>
      drafts().pipe(
        Effect.flatMap((dispatcher) => dispatcher.listForThread(threadId)),
        Effect.mapError(routineFailure),
      ),
    create: (threadId, input) =>
      drafts().pipe(
        Effect.flatMap((dispatcher) =>
          dispatcher.createApprovedForThread(threadId, threadTimezone(threadId), input),
        ),
        Effect.mapError(routineFailure),
      ),
    update: (threadId, routineId, input) =>
      drafts().pipe(
        Effect.flatMap((dispatcher) =>
          dispatcher.updateApprovedForThread(
            threadId,
            RoutineId.make(routineId),
            threadTimezone(threadId),
            input,
          ),
        ),
        Effect.mapError(routineFailure),
      ),
    delete: (threadId, routineIds) =>
      drafts().pipe(
        Effect.flatMap((dispatcher) =>
          dispatcher.deleteForThread(
            threadId,
            routineIds.map((routineId) => RoutineId.make(routineId)),
          ),
        ),
        Effect.mapError(routineFailure),
      ),
  };

  return AkeruSettingsTools.of({
    runTool,
    requestCredential,
    postCard,
    readCardAnswer,
    routines,
  });
});

let activeSettingsTools: AkeruSettingsToolsShape | undefined;

/**
 * Publishes the tools for handlers built outside this layer's context: the
 * Mastra catalog in AgentController and the `/mcp` routes.
 */
export const activateAkeruSettingsTools = (tools: AkeruSettingsToolsShape) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      activeSettingsTools = tools;
    }),
    () =>
      Effect.sync(() => {
        if (activeSettingsTools === tools) activeSettingsTools = undefined;
      }),
  );

export const layer = Layer.effect(
  AkeruSettingsTools,
  make.pipe(Effect.tap((tools) => activateAkeruSettingsTools(tools))),
);

const unavailable = Effect.fail(toolError("Akeru settings tools are not running on this server."));

/** The active settings tools, for handlers outside the server's layer graph. */
export const readActiveAkeruSettingsTools = (): Effect.Effect<
  AkeruSettingsToolsShape,
  AkeruSettingsToolError
> => (activeSettingsTools ? Effect.succeed(activeSettingsTools) : unavailable);

const timezones = new Map<string, string>();

/** Remembers the person's timezone from each turn, for routines made by bots outside Mastra. */
export function rememberThreadTimezone(threadId: string, timezone: string | undefined): void {
  if (timezone) timezones.set(threadId, timezone);
}

function threadTimezone(threadId: ThreadId): string {
  return timezones.get(String(threadId)) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Runs a settings effect for a Promise-based tool API, failing with its plain message. */
async function runForTool<A>(
  run: (tools: AkeruSettingsToolsShape) => Effect.Effect<A, AkeruSettingsToolError>,
): Promise<A> {
  const exit = await Effect.runPromiseExit(
    readActiveAkeruSettingsTools().pipe(Effect.flatMap(run)),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  const error = exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error;
  throw new Error(error instanceof AkeruSettingsToolError ? error.message : "The tool failed.");
}

/** Catalog handlers for the Mastra harness. Approval was granted by the tool runtime. */
export function akeruSettingsCatalogHandlers(
  context: () => AkeruSettingsToolContext,
): Record<AkeruSettingsToolId, AkeruCatalogToolHandler> {
  return Object.fromEntries(
    AKERU_SETTINGS_TOOL_IDS.map((toolId) => [
      toolId,
      ({ input }) => runForTool((tools) => tools.runTool(toolId, input, context())),
    ]),
  ) as Record<AkeruSettingsToolId, AkeruCatalogToolHandler>;
}

/** `akeru_request_credential` for the Mastra harness. */
export function createAkeruRequestCredentialTools(threadId: string): ToolsInput {
  return {
    [AKERU_REQUEST_CREDENTIAL_TOOL_NAME]: createTool({
      id: AKERU_REQUEST_CREDENTIAL_TOOL_NAME,
      description: AKERU_REQUEST_CREDENTIAL_TOOL_DESCRIPTION,
      inputSchema: z.fromJSONSchema(akeruToolJsonSchema(AkeruRequestCredentialInput) as never, {
        defaultTarget: "draft-7",
      }),
      // The user's own Save is the consent; the tool only shows a card.
      requireApproval: false,
      execute: (input) =>
        runForTool((tools) => tools.requestCredential(input, { threadId: threadId as ThreadId })),
    }),
  };
}
