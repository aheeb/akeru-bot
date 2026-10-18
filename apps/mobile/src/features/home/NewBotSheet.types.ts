import type { BotAvatar } from "@akeru/contracts";

export interface NewBotSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onCreate: (input: {
    readonly name: string;
    readonly avatar: BotAvatar;
  }) => Promise<void>;
}
