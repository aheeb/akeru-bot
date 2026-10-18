/**
 * The chats Settings → Feedback chats lists: project chats, the coding chats
 * without a bot that feedback starts. The iPhone chat list shows only bot and
 * group chats, so this is where these stay reachable.
 *
 * @module features/feedback/feedbackChats
 */
import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";

import { isTeammateChat, sortThreadsForListV2 } from "../threads/threadListV2";

/** Unarchived chats without a bot or group, newest first. */
export function feedbackChats(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return sortThreadsForListV2(
    threads.filter((thread) => thread.archivedAt === null && !isTeammateChat(thread)),
  );
}
