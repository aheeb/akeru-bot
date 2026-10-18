import * as Schema from "effect/Schema";

import {
  BotId,
  GroupId,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ImageProviderId } from "./imageGeneration.ts";
import { McpServerId } from "./mcpServer.ts";
import { RoutineId } from "./routines.ts";
import {
  ChatGptRealtimeVoice,
  VoiceProvider,
  VoiceSynthesisProvider,
  VoiceTranscriptionProvider,
} from "./voiceCall.ts";
// A leaf module: importing orchestration here would cycle through akeruTools.
import { BotAvatar, BotEngine, BotProactivityLevel } from "./botProfile.ts";

/**
 * Tools that let a bot do what a person does in Settings and bot settings. Each
 * groups related actions behind `action` so the tool list stays short. The
 * approval class depends on the action: reads and reversible changes run at
 * once, cost or privilege changes ask as `production`, destructive ones ask as
 * `delete`. Secrets never pass through these tools; bots ask for them with
 * `akeru_request_credential`.
 */
export const AKERU_SETTINGS_TOOL_IDS = [
  "ManageBots",
  "ManageGroups",
  "ManageRoutines",
  "ManageChannels",
  "ConnectApp",
  "ManageSettings",
  "ManageChat",
] as const;
export type AkeruSettingsToolId = (typeof AKERU_SETTINGS_TOOL_IDS)[number];

export function isAkeruSettingsToolId(toolId: string): toolId is AkeruSettingsToolId {
  return (AKERU_SETTINGS_TOOL_IDS as ReadonlyArray<string>).includes(toolId);
}

const RuntimeModeChoice = Schema.Literals([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
]);
const SandboxChoice = Schema.Literals([
  "local",
  "e2b",
  "daytona",
  "vercel",
  "upstash",
  "ascii",
  "railway",
  "tenki",
]);
const ChannelProviderChoice = Schema.Literals([
  "telegram",
  "imessage",
  "whatsapp",
  "slack",
  "discord",
]);
const PersonalityTone = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

const BotConfigFields = {
  title: Schema.optional(TrimmedNonEmptyString),
  /** An empty string clears it. */
  description: Schema.optional(Schema.String),
  avatar: Schema.optional(BotAvatar),
  /** Provider instance and model, such as `{ provider: "codex", model: "gpt-5.5" }`. */
  engine: Schema.optional(BotEngine),
  sandbox: Schema.optional(SandboxChoice),
  runtimeMode: Schema.optional(RuntimeModeChoice),
  personalityTone: Schema.optional(PersonalityTone),
  voiceEnabled: Schema.optional(Schema.Boolean),
  /** Token cap per usage window; 0 removes the cap. */
  usageCapTokens: Schema.optional(NonNegativeInt),
  imageProvider: Schema.optional(ImageProviderId),
} as const;

export const AkeruManageBotsInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({
    action: Schema.Literal("create"),
    name: TrimmedNonEmptyString,
    ...BotConfigFields,
    groupId: Schema.optional(GroupId),
  }),
  Schema.Struct({
    action: Schema.Literal("update"),
    /** Defaults to this bot. */
    botId: Schema.optional(BotId),
    name: Schema.optional(TrimmedNonEmptyString),
    ...BotConfigFields,
    /** Connectors this bot may not use. Replaces the whole list. */
    disabledMcpServerIds: Schema.optional(Schema.Array(McpServerId)),
    /** off, light (own follow-ups), or on (follow-ups plus check-ins every 4 hours, 09-21). */
    proactivity: Schema.optional(BotProactivityLevel),
  }),
  Schema.Struct({
    action: Schema.Literals(["archive", "restore", "delete"]),
    botId: BotId,
  }),
  Schema.Struct({ action: Schema.Literal("usage"), botId: Schema.optional(BotId) }),
]);
export type AkeruManageBotsInput = typeof AkeruManageBotsInput.Type;

export const AkeruManageGroupsInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({
    action: Schema.Literal("add-member"),
    groupId: GroupId,
    botId: BotId,
  }),
  Schema.Struct({
    action: Schema.Literals(["remove-member", "set-boss"]),
    groupId: GroupId,
    botId: BotId,
  }),
  Schema.Struct({
    action: Schema.Literal("rename"),
    groupId: GroupId,
    name: TrimmedNonEmptyString,
  }),
  Schema.Struct({ action: Schema.Literal("delete"), groupId: GroupId }),
]);
export type AkeruManageGroupsInput = typeof AkeruManageGroupsInput.Type;

export const AkeruManageRoutinesInput = Schema.Struct({
  action: Schema.Literals(["run-now", "pause", "resume", "list-runs"]),
  routineId: RoutineId,
});
export type AkeruManageRoutinesInput = typeof AkeruManageRoutinesInput.Type;

export const AkeruManageChannelsInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({
    action: Schema.Literal("attach"),
    connectionId: TrimmedNonEmptyString,
    /** Defaults to this bot and this chat's project. */
    botId: Schema.optional(BotId),
    projectId: Schema.optional(ProjectId),
  }),
  Schema.Struct({
    action: Schema.Literals(["detach", "disconnect", "reconnect"]),
    provider: ChannelProviderChoice,
    botId: Schema.optional(BotId),
  }),
]);
export type AkeruManageChannelsInput = typeof AkeruManageChannelsInput.Type;

export const AkeruConnectAppInput = Schema.Struct({
  /** The Composio toolkit slug from SearchPlugins, such as "gmail". */
  app: TrimmedNonEmptyString,
  /** A name for this account when the person connects more than one. */
  alias: Schema.optional(TrimmedNonEmptyString),
});
export type AkeruConnectAppInput = typeof AkeruConnectAppInput.Type;

/** Settings only the person may change; the tool explains why instead of acting. */
export const AKERU_USER_ONLY_SETTINGS = [
  "pairing",
  "connected-clients",
  "agent-browser-access",
  "environment-security",
] as const;

export const AkeruManageSettingsInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("read") }),
  Schema.Struct({
    action: Schema.Literal("voice"),
    enabled: Schema.optional(Schema.Boolean),
    provider: Schema.optional(VoiceProvider),
    /** ChatGPT and OpenAI realtime voice. */
    voice: Schema.optional(ChatGptRealtimeVoice),
    /** xai is Grok: it uses the Grok login, or an xAI key from akeru_request_credential. openrouter needs an OpenRouter key. */
    transcriptionProvider: Schema.optional(VoiceTranscriptionProvider),
    synthesisProvider: Schema.optional(VoiceSynthesisProvider),
    /** Voice id for the synthesis provider, from its voice list. */
    synthesisVoice: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  }),
  Schema.Struct({
    action: Schema.Literal("image-generation"),
    chatgptEnabled: Schema.optional(Schema.Boolean),
    grokEnabled: Schema.optional(Schema.Boolean),
    defaultProvider: Schema.optional(ImageProviderId),
  }),
  Schema.Struct({
    action: Schema.Literal("memory"),
    enabled: Schema.optional(Schema.Boolean),
    privateBotMemory: Schema.optional(Schema.Boolean),
    sharedProjectMemory: Schema.optional(Schema.Literals(["ask", "auto"])),
  }),
  Schema.Struct({ action: Schema.Literals(AKERU_USER_ONLY_SETTINGS) }),
]);
export type AkeruManageSettingsInput = typeof AkeruManageSettingsInput.Type;

export const AkeruManageChatInput = Schema.Struct({
  action: Schema.Literals(["archive", "unarchive", "pin", "unpin", "rename"]),
  /** Defaults to this chat. */
  threadId: Schema.optional(ThreadId),
  /** For rename. */
  title: Schema.optional(TrimmedNonEmptyString),
});
export type AkeruManageChatInput = typeof AkeruManageChatInput.Type;

export const AkeruSettingsToolInputSchemas = {
  ManageBots: AkeruManageBotsInput,
  ManageGroups: AkeruManageGroupsInput,
  ManageRoutines: AkeruManageRoutinesInput,
  ManageChannels: AkeruManageChannelsInput,
  ConnectApp: AkeruConnectAppInput,
  ManageSettings: AkeruManageSettingsInput,
  ManageChat: AkeruManageChatInput,
} as const satisfies Record<AkeruSettingsToolId, Schema.Top>;

export const AKERU_SETTINGS_TOOL_DESCRIPTIONS: Record<AkeruSettingsToolId, string> = {
  ManageBots:
    "List, create, change, archive, restore, or delete the user's bots, or read a bot's usage. " +
    "update changes any bot setting: name, avatar, engine, sandbox, runtime mode, personality, voice, usage cap, proactivity, and disabled connectors (disabledMcpServerIds). " +
    "botId defaults to you.",
  ManageGroups:
    "List groups, add or remove a bot, make a bot the boss, rename, or delete a group. Create groups with CreateChannel.",
  ManageRoutines:
    "Run a routine now, pause or resume it, or list its recent runs. Get routine ids from akeru_list_routines.",
  ManageChannels:
    "List channel connections, attach a saved connection to a bot, or detach, disconnect, or reconnect a bot's Telegram, Slack, Discord, WhatsApp, or iMessage channel. " +
    "To connect a new channel, ask for its tokens with akeru_request_credential.",
  ConnectApp:
    "Start connecting an app such as Gmail, Google Calendar, or Notion through Composio. " +
    "Posts a Connect card with the sign-in link; the person taps it to grant access. " +
    "If Composio itself is not set up, ask for its key with akeru_request_credential first.",
  ManageSettings:
    "Read settings, or change voice (provider, voice, transcription and speech providers; xai transcription uses the Grok login; openrouter transcription needs an OpenRouter key from akeru_request_credential), image generation (enable providers, default), or memory settings. " +
    "Pairing, connected clients, agent browser access, and environment security are user-only.",
  ManageChat: "Archive, unarchive, pin, unpin, or rename a chat. threadId defaults to this chat.",
};

type ApprovalClass = "none" | "production" | "delete";

function field(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null
    ? Object.getOwnPropertyDescriptor(input, key)?.value
    : undefined;
}

const BOT_PRIVILEGE_FIELDS = [
  "engine",
  "sandbox",
  "runtimeMode",
  "usageCapTokens",
  "imageProvider",
  "disabledMcpServerIds",
] as const;

/**
 * The approval class of one call. Cost and privilege changes are `production`,
 * destructive ones `delete`, and the rest run without asking.
 */
export function akeruSettingsToolApprovalClass(
  toolId: AkeruSettingsToolId,
  input: unknown,
): ApprovalClass {
  const action = field(input, "action");
  switch (toolId) {
    case "ManageBots":
      if (action === "delete") return "delete";
      if (action === "archive") return "production";
      if (action === "create" || action === "update") {
        // Check-ins cost tokens, so turning them on asks; lowering never does.
        if (field(input, "proactivity") === "on") return "production";
        const sandbox = field(input, "sandbox");
        return BOT_PRIVILEGE_FIELDS.some(
          (key) => field(input, key) !== undefined && !(key === "sandbox" && sandbox === "local"),
        )
          ? "production"
          : "none";
      }
      return "none";
    case "ManageGroups":
      return action === "delete" ? "delete" : "none";
    case "ManageRoutines":
      return action === "run-now" ? "production" : "none";
    case "ManageChannels":
      if (action === "disconnect") return "delete";
      return action === "attach" ? "production" : "none";
    case "ConnectApp":
      return "none";
    case "ManageSettings":
      return action === "image-generation" || action === "memory" ? "production" : "none";
    case "ManageChat":
      return "none";
  }
}

/** Why a user-only setting stays with the person. */
export function akeruUserOnlySettingReason(
  setting: (typeof AKERU_USER_ONLY_SETTINGS)[number],
): string {
  switch (setting) {
    case "pairing":
    case "connected-clients":
      return "Pairing devices and revoking clients decide who can reach this environment, so only the person can change them.";
    case "agent-browser-access":
      return "Agent browser access lets bots use the person's own browser and sign-ins, so only the person can turn it on or off.";
    case "environment-security":
      return "Environment security settings protect the whole environment, so only the person can change them.";
  }
}
