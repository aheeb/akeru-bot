import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import { hasUnseenCompletion, threadActivityAt } from "@akeru/client-runtime/state/thread-unread";
import {
  type BotId,
  type EnvironmentId,
  isGroupBotMember,
  type OrchestrationGroup,
} from "@akeru/contracts";

/** `/threads/<environment>/<thread>` from the workspace path, as a scoped key. */
export function focusedThreadKey(pathname: string): string | null {
  const parts = pathname.split("/");
  if (parts.length < 4 || parts[1] !== "threads" || !parts[2] || !parts[3]) return null;
  return `${decodeURIComponent(parts[2])}\n${decodeURIComponent(parts[3])}`;
}

type MuteThread = Pick<EnvironmentThreadShell, "environmentId" | "botId" | "groupId">;

/**
 * Whether a chat stays quiet on this device. A solo chat follows its bot's
 * switch. A group chat stays loud unless every bot in it is muted, so muting
 * one chatty member never hides a question from the others.
 */
export function isChatMuted(input: {
  readonly thread: MuteThread;
  readonly groups: ReadonlyArray<OrchestrationGroup>;
  readonly isBotMuted: (environmentId: EnvironmentId, botId: BotId) => boolean;
}): boolean {
  const { thread, isBotMuted } = input;
  if (thread.groupId) {
    const group = input.groups.find((candidate) => candidate.id === thread.groupId);
    const botIds = group?.members.filter(isGroupBotMember).map((member) => member.botId) ?? [];
    return botIds.length > 0 && botIds.every((botId) => isBotMuted(thread.environmentId, botId));
  }
  return thread.botId != null && isBotMuted(thread.environmentId, thread.botId);
}

/**
 * The app icon badge: bot and group chats with activity the user has not
 * seen on this device. Archived and muted chats and subagent threads do not
 * count.
 */
export function unreadChatCount(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly visitReference: (thread: EnvironmentThreadShell) => string | null;
  readonly isMuted: (thread: EnvironmentThreadShell) => boolean;
}): number {
  let count = 0;
  for (const thread of input.threads) {
    if (thread.archivedAt !== null || thread.parentThreadId != null) continue;
    if (!thread.botId && !thread.groupId) continue;
    const reference = input.visitReference(thread);
    if (!hasUnseenCompletion(threadActivityAt(thread), reference ?? undefined)) continue;
    if (input.isMuted(thread)) continue;
    count += 1;
  }
  return count;
}

/** Bot ids muted on this device in one environment, from `environmentId:botId` keys, sorted. */
export function mutedBotIdsForEnvironment(
  mutedBotKeys: ReadonlySet<string>,
  environmentId: string,
): string[] {
  const prefix = `${environmentId}:`;
  return [...mutedBotKeys]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();
}
