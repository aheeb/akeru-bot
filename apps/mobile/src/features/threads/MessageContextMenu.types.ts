import type { MessageReactionOption } from "@akeru/client-runtime/message-reactions";
import type { ReactElement } from "react";

export interface MessageContextMenuProps {
  /** The message's sent time, shown as the menu's header. */
  readonly title: string;
  readonly copyText: string;
  readonly selected: MessageReactionOption | null;
  readonly onChangeReaction?: ((next: MessageReactionOption | null) => void) | undefined;
  readonly onReply?: (() => void) | undefined;
  /** The bubble; a pressable so the long press reaches it. */
  readonly children: ReactElement;
}
