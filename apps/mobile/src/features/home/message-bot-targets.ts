import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/models";
import { groupChatBots } from "../threads/threadIdentity";
import type {
  BotAvatar,
  BotId,
  EnvironmentId,
  GroupId,
  OrchestrationBot,
  OrchestrationGroup,
  RuntimeMode,
  ThreadId,
} from "@akeru/contracts";

/** Who a chat belongs to: one bot, or a group of bots. */
export type MessageBotOwner = { readonly botId: BotId } | { readonly groupId: GroupId };

/** One row of the "Message a bot" picker. */
export interface MessageBotTarget {
  readonly key: string;
  readonly kind: "bot" | "group";
  readonly environmentId: EnvironmentId;
  readonly owner: MessageBotOwner;
  readonly name: string;
  /** Bots only; groups show their members instead. */
  readonly avatar: BotAvatar | null;
  /** Groups only: member bots, lead first, for the avatar stack. */
  readonly members: ReadonlyArray<OrchestrationBot>;
  /** Runtime mode for a fresh chat: the bot's, or the lead bot's for a group. */
  readonly runtimeMode: RuntimeMode | undefined;
  readonly latestChat: {
    readonly threadId: ThreadId;
    readonly activityAt: string;
    readonly preview: string | null;
  } | null;
}

export interface MessageBotEnvironment {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<OrchestrationBot>;
  readonly groups: ReadonlyArray<OrchestrationGroup>;
}

/**
 * Whether a thread is a top-level, unarchived chat of the owner. Delegated
 * subthreads carry a bot id too, but they are not the bot's own chat.
 */
export function isOwnedChat(
  thread: EnvironmentThreadShell,
  environmentId: EnvironmentId,
  owner: MessageBotOwner,
): boolean {
  if (thread.environmentId !== environmentId || thread.archivedAt !== null) return false;
  if ((thread.parentThreadId ?? null) !== null) return false;
  if ("groupId" in owner) return thread.groupId === owner.groupId;
  return thread.botId === owner.botId && (thread.groupId ?? null) === null;
}

/** The owner's most recently active chat, or null when it has none yet. */
export function latestChatFor(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  environmentId: EnvironmentId,
  owner: MessageBotOwner,
): EnvironmentThreadShell | null {
  let latest: EnvironmentThreadShell | null = null;
  for (const thread of threads) {
    if (!isOwnedChat(thread, environmentId, owner)) continue;
    if (latest === null || thread.updatedAt > latest.updatedAt) latest = thread;
  }
  return latest;
}

function previewLine(thread: EnvironmentThreadShell): string | null {
  const text = thread.latestMessagePreview?.text.replace(/\s+/g, " ").trim() ?? "";
  return text.length > 0 ? text : null;
}

function target(
  kind: MessageBotTarget["kind"],
  environmentId: EnvironmentId,
  owner: MessageBotOwner,
  fields: Pick<MessageBotTarget, "name" | "avatar" | "runtimeMode" | "members">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): MessageBotTarget {
  const latest = latestChatFor(threads, environmentId, owner);
  const id = "groupId" in owner ? owner.groupId : owner.botId;
  return {
    key: `${environmentId}:${kind}:${id}`,
    kind,
    environmentId,
    owner,
    ...fields,
    latestChat: latest
      ? { threadId: latest.id, activityAt: latest.updatedAt, preview: previewLine(latest) }
      : null,
  };
}

function compareTargets(left: MessageBotTarget, right: MessageBotTarget): number {
  const leftAt = left.latestChat?.activityAt ?? null;
  const rightAt = right.latestChat?.activityAt ?? null;
  if (leftAt !== rightAt) {
    if (leftAt === null) return 1;
    if (rightAt === null) return -1;
    return leftAt > rightAt ? -1 : 1;
  }
  return left.name.localeCompare(right.name);
}

/**
 * Every unarchived bot and every group the client can see, most recently
 * active first. Bots and groups without a chat follow in name order.
 */
export function buildMessageBotTargets(
  environments: ReadonlyArray<MessageBotEnvironment>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): {
  readonly bots: ReadonlyArray<MessageBotTarget>;
  readonly groups: ReadonlyArray<MessageBotTarget>;
} {
  const bots: MessageBotTarget[] = [];
  const groups: MessageBotTarget[] = [];
  for (const environment of environments) {
    const { environmentId } = environment;
    for (const bot of environment.bots) {
      if (bot.archivedAt !== null) continue;
      bots.push(
        target(
          "bot",
          environmentId,
          { botId: bot.id },
          { name: bot.name, avatar: bot.avatar, runtimeMode: bot.runtimeMode, members: [] },
          threads,
        ),
      );
    }
    for (const group of environment.groups) {
      const lead = environment.bots.find((bot) => bot.id === group.bossBotId);
      groups.push(
        target(
          "group",
          environmentId,
          { groupId: group.id },
          {
            name: group.name,
            avatar: null,
            runtimeMode: lead?.runtimeMode,
            members: groupChatBots(group, environment.bots),
          },
          threads,
        ),
      );
    }
  }
  return { bots: bots.sort(compareTargets), groups: groups.sort(compareTargets) };
}
