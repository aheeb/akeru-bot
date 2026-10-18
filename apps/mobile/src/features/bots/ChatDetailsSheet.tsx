import type { ChatDetailsSheetProps } from "./ChatDetailsSheet.types";

/** Android keeps bot and group details in the composer's settings for now; iOS has a native sheet. */
export const NATIVE_CHAT_DETAILS = false;

export function ChatDetailsSheet(_props: ChatDetailsSheetProps): null {
  return null;
}
