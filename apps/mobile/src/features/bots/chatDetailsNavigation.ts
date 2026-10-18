import type { EnvironmentId, MessageId, ThreadId } from "@akeru/contracts";
import { createContext, use } from "react";

import type { RoutineRouteParams } from "../threads/ThreadRoutinesScreen";
import type { ChatDetailsTarget } from "./ChatDetailsSheet.types";

/**
 * Screens of the details sheet's own stack. Memory and Routines keep the
 * route names the chat settings sheet uses, so their screens push and pop
 * here unchanged.
 */
export type ChatDetailsStackParams = {
  BotDetails: undefined;
  BotProfileEdit: undefined;
  BotComputer: undefined;
  BotLibrary: undefined;
  BotComputerViewer: undefined;
  GroupDetails: undefined;
  ThreadSettingsMemory: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  };
  ThreadSettingsRoutines: RoutineRouteParams["ThreadSettingsRoutines"];
  ThreadSettingsRoutineDetail: RoutineRouteParams["ThreadSettingsRoutineDetail"];
  ThreadSettingsRoutineEdit: RoutineRouteParams["ThreadSettingsRoutineEdit"];
};

export const ChatDetailsTargetContext = createContext<ChatDetailsTarget | null>(null);

/** The chat the open details sheet belongs to. */
export function useChatDetailsTarget(): ChatDetailsTarget {
  const target = use(ChatDetailsTargetContext);
  if (!target) {
    throw new Error("useChatDetailsTarget must be used inside ChatDetailsSheet.");
  }
  return target;
}

/** A message to open in its chat, such as a file chosen in the bot's Library. */
export interface ChatDetailsMessageTarget {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
}

/**
 * Closes the details sheet and shows a message in its chat. Null where the
 * sheet cannot leave for another chat.
 */
export const ChatDetailsOpenMessageContext = createContext<
  ((target: ChatDetailsMessageTarget) => void) | null
>(null);
