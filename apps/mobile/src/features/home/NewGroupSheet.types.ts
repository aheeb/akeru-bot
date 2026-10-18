import type { BotId, OrchestrationBot } from "@akeru/contracts";

export interface NewGroupSheetProps {
  readonly visible: boolean;
  readonly bots: ReadonlyArray<OrchestrationBot>;
  readonly onClose: () => void;
  readonly onCreate: (input: {
    readonly name: string;
    readonly botIds: ReadonlyArray<BotId>;
  }) => Promise<void>;
}
