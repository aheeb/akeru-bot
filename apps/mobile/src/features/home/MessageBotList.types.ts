import type { MessageBotTarget } from "./message-bot-targets";

export interface MessageBotListProps {
  readonly bots: ReadonlyArray<MessageBotTarget>;
  readonly groups: ReadonlyArray<MessageBotTarget>;
  /** Environment label per target key, shown only when targets span environments. */
  readonly environmentLabelFor: (target: MessageBotTarget) => string | null;
  /** Explains where shared content goes, when the picker opened from the share sheet. */
  readonly shareHint: string | null;
  /** The row whose chat is opening; every row is disabled meanwhile. */
  readonly busyKey: string | null;
  readonly onOpen: (target: MessageBotTarget) => void;
  readonly onNewChat: (target: MessageBotTarget) => void;
}
