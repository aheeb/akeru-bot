import {
  type ThreadActivityShell,
  threadActivityAt,
} from "@akeru/client-runtime/state/thread-unread";
import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import { threadSearchMatchKey } from "@akeru/client-runtime/state/thread-search";
import { activeThreadAnchorTimestampMs } from "@akeru/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@akeru/contracts";

import type { PendingNewTask } from "../../state/use-pending-new-tasks";

/**
 * Thread List v2 model, ported from the web sidebar v2
 * (apps/web/src/components/Sidebar.logic.ts + SidebarV2.tsx).
 *
 * Four visual states, three colors: color is reserved for "act now"
 * (approval), "in motion" (working), and "broken" (failed). Ready is the
 * unlabeled resting state.
 */
export type ThreadListV2Status = "approval" | "input" | "working" | "failed" | "ready";

export function resolveThreadListV2Status(
  thread: Pick<EnvironmentThreadShell, "hasPendingApprovals" | "hasPendingUserInput" | "session">,
): ThreadListV2Status {
  if (thread.hasPendingApprovals) {
    return "approval";
  }
  if (thread.hasPendingUserInput) {
    return "input";
  }
  if (thread.session?.status === "running" || thread.session?.status === "starting") {
    return "working";
  }
  if (thread.session?.status === "error") {
    return "failed";
  }
  return "ready";
}

/** First VALID timestamp wins: a present-yet-malformed string falls through
    to the next candidate rather than sinking the row to the epoch. */
function firstValidTimestampMs(...candidates: ReadonlyArray<string | null | undefined>): number {
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const parsed = Date.parse(candidate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

/**
 * v2 sort: most recent activity on top, like Messages. A chat moves up when you
 * send to it, when its bot finishes or stops, or when it waits on you; streaming
 * does not move it, so a row never jumps while a bot types. Creation and
 * un-settling count as activity, so a new or un-settled chat starts at the top.
 */
export function sortThreadsForListV2<
  T extends {
    readonly id: string;
    readonly createdAt: string;
    readonly unsettledAt?: string | null | undefined;
    readonly latestUserMessageAt?: string | null | undefined;
  } & Partial<ThreadActivityShell>,
>(threads: readonly T[]): T[] {
  // .sort() on a copy, not .toSorted(): Hermes doesn't ship the ES2023
  // change-by-copy array methods.
  return [...threads].sort(
    (left, right) =>
      threadRecencyMs(right) - threadRecencyMs(left) || left.id.localeCompare(right.id),
  );
}

function threadRecencyMs(
  thread: {
    readonly createdAt: string;
    readonly unsettledAt?: string | null | undefined;
    readonly latestUserMessageAt?: string | null | undefined;
  } & Partial<ThreadActivityShell>,
): number {
  const activityAt =
    thread.updatedAt !== undefined ? threadActivityAt(thread as ThreadActivityShell) : null;
  return Math.max(
    activeThreadAnchorTimestampMs(thread),
    firstValidTimestampMs(thread.latestUserMessageAt),
    firstValidTimestampMs(activityAt),
  );
}

export interface ThreadListV2Item {
  readonly thread: EnvironmentThreadShell;
}

export interface ThreadListV2ThreadListItem {
  readonly type: "v2-thread";
  readonly key: string;
  readonly item: ThreadListV2Item;
}

export interface ThreadListV2PendingListItem {
  readonly type: "v2-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  /** First queued row after the chats draws the PENDING divider. */
  readonly showPendingDivider: boolean;
}

export type ThreadListV2ListItem = ThreadListV2ThreadListItem | ThreadListV2PendingListItem;

/** Builds the mobile list order: chats newest first, then queued new chats. */
export function buildThreadListV2ListItems(input: {
  readonly items: ReadonlyArray<ThreadListV2Item>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
}): ThreadListV2ListItem[] {
  return [
    ...input.items.map(
      (item): ThreadListV2ListItem => ({
        type: "v2-thread",
        key: `v2-thread:${item.thread.environmentId}:${item.thread.id}`,
        item,
      }),
    ),
    ...input.pendingTasks.map(
      (pendingTask, index): ThreadListV2ListItem => ({
        type: "v2-pending",
        key: `v2-pending:${pendingTask.message.messageId}`,
        pendingTask,
        showPendingDivider: index === 0,
      }),
    ),
  ];
}

/** Bot and group chats: the conversations the iPhone list shows. */
export function isTeammateChat(thread: Pick<EnvironmentThreadShell, "botId" | "groupId">): boolean {
  return thread.botId != null || thread.groupId != null;
}

/** Lookup key for `participantNames`. Bot and group ids are scoped to their environment. */
export function threadListV2NameKey(
  environmentId: EnvironmentId,
  kind: "bot" | "group",
  id: string,
): string {
  return `${environmentId}:${kind}:${id}`;
}

function participantNameMatches(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "botId" | "groupId">,
  query: string,
  names: ReadonlyMap<string, string> | undefined,
): boolean {
  if (!names || names.size === 0) return false;
  const botName = thread.botId
    ? names.get(threadListV2NameKey(thread.environmentId, "bot", thread.botId))
    : undefined;
  if (botName?.toLocaleLowerCase().includes(query)) return true;
  const groupName = thread.groupId
    ? names.get(threadListV2NameKey(thread.environmentId, "group", thread.groupId))
    : undefined;
  return groupName?.toLocaleLowerCase().includes(query) === true;
}

/**
 * Filters the live chats and orders them newest first, like Messages. Every
 * chat counts as active: a settle, snooze, or pin left by an older client
 * never hides a chat or holds it out of order.
 */
export function buildThreadListV2Items(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  readonly matchedThreadKeys?: ReadonlySet<string>;
  /** Bot and group names keyed by `threadListV2NameKey`, so a search for a
      bot or group name finds its chats. */
  readonly participantNames?: ReadonlyMap<string, string>;
  /** Shows only bot and group chats; project chats stay out of the list. */
  readonly teammateChatsOnly?: boolean;
}): ThreadListV2Item[] {
  const query = input.searchQuery.trim().toLocaleLowerCase();
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;

  const visible: EnvironmentThreadShell[] = [];
  for (const thread of input.threads) {
    if (input.teammateChatsOnly === true && !isTeammateChat(thread)) continue;
    if (input.environmentId !== null && thread.environmentId !== input.environmentId) continue;
    if (projectKeys !== null && !projectKeys.has(`${thread.environmentId}:${thread.projectId}`)) {
      continue;
    }
    if (
      query.length > 0 &&
      !thread.title.toLocaleLowerCase().includes(query) &&
      !participantNameMatches(thread, query, input.participantNames) &&
      input.matchedThreadKeys?.has(
        threadSearchMatchKey({
          environmentId: thread.environmentId,
          threadId: thread.id,
        }),
      ) !== true
    ) {
      continue;
    }
    visible.push(thread);
  }
  return sortThreadsForListV2(visible).map((thread) => ({ thread }));
}
