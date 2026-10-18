import type { BotId, EnvironmentId, GroupId, MessageId, ThreadId } from "@akeru/contracts";

/** The chat whose bot or group the details sheet shows. */
export type ChatDetailsTarget =
  | {
      readonly kind: "bot";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly botId: BotId;
    }
  | {
      readonly kind: "group";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly groupId: GroupId;
    };

export interface ChatDetailsSheetProps {
  /** The open sheet's chat; null keeps the sheet closed. */
  readonly target: ChatDetailsTarget | null;
  readonly onClose: () => void;
  /** Closes the sheet and shows a message in its chat, for the bot's Library. */
  readonly onOpenMessage?: (target: {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
  }) => void;
}
