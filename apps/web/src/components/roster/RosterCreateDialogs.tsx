import { BotId, GroupId } from "@akeru/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "../../i18n";
import { randomUUID } from "../../lib/utils";
import { closeRosterCreate, useRosterCreateStore } from "../../rosterCreateStore";
import { botEnvironment } from "../../state/bots";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { DEFAULT_BOT_RUNTIME_MODE } from "./botSandbox";
import { NewBotDialog } from "./NewBotDialog";
import { NewGroupDialog, type NewGroupInput } from "./NewGroupDialog";
import { useRosterStore } from "./rosterStore";
import type { BotAvatar } from "./types";

/**
 * Runs one create-bot submission at a time. `NewBotDialog` stays mounted while
 * the command is awaited, so a second submit would dispatch a second create and
 * leave the pending-selection id on whichever request happened to settle last.
 * The latch is a ref rather than state because both submits land before React
 * has re-rendered the dialog with `submitting`.
 */
export async function runCreateBotOnce(
  inFlight: { current: boolean },
  create: () => Promise<void>,
): Promise<void> {
  if (inFlight.current) return;
  inFlight.current = true;
  try {
    await create();
  } finally {
    inFlight.current = false;
  }
}

/**
 * The New bot and New group dialogs, mounted once for the app. The roster's
 * create menu and the command palette open them through `openRosterCreate`.
 */
export function RosterCreateDialogs() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const open = useRosterCreateStore((state) => state.open);
  const bots = useRosterStore((state) => state.bots);
  const createBotCommand = useAtomCommand(botEnvironment.create, { reportFailure: false });
  const createGroupCommand = useAtomCommand(botEnvironment.groups.create, {
    reportFailure: false,
  });
  const [pendingCreatedBotId, setPendingCreatedBotId] = useState<string | null>(null);
  const [creatingBot, setCreatingBot] = useState(false);
  const creatingBotRef = useRef(false);

  const handleCreateBot = ({ name, avatar }: { name: string; avatar: BotAvatar }) =>
    runCreateBotOnce(creatingBotRef, async () => {
      if (environmentId === null) {
        toastManager.add({ type: "error", title: t("Connect an environment first") });
        return;
      }
      setCreatingBot(true);
      try {
        const botId = BotId.make(`bot-${randomUUID()}`);
        const result = await createBotCommand({
          environmentId,
          input: {
            botId,
            name: name.trim(),
            title: "Assistant",
            label: null,
            description: null,
            avatar,
            engine: null,
            sandbox: null,
            runtimeMode: DEFAULT_BOT_RUNTIME_MODE,
            usageCap: null,
            groupId: null,
          },
        });
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: t("Could not create bot") });
          return;
        }
        closeRosterCreate();
        setPendingCreatedBotId(botId);
      } finally {
        setCreatingBot(false);
      }
    });

  const handleCreateGroup = async (input: NewGroupInput) => {
    if (environmentId === null) {
      toastManager.add({ type: "error", title: t("Connect an environment first") });
      return;
    }
    const groupId = GroupId.make(`group-${randomUUID()}`);
    const result = await createGroupCommand({
      environmentId,
      input: {
        groupId,
        name: input.name,
        bossBotId: BotId.make(input.bossBotId),
        specialistBotIds: input.specialistBotIds.map((botId) => BotId.make(botId)),
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: t("Could not create group") });
      return;
    }
    closeRosterCreate();
    void navigate({ to: "/groups/$groupId", params: { groupId } });
  };

  // A new bot opens once the roster projection has it.
  useEffect(() => {
    if (pendingCreatedBotId === null) return;
    const bot = bots.find((candidate) => candidate.id === pendingCreatedBotId);
    if (!bot) return;
    useRosterStore.getState().selectBot(bot.id);
    setPendingCreatedBotId(null);
    void navigate({ to: "/", replace: true });
  }, [bots, navigate, pendingCreatedBotId]);

  const closeOnDismiss = (next: boolean) => {
    if (!next) closeRosterCreate();
  };

  return (
    <>
      {open === "bot" ? (
        <NewBotDialog
          open
          submitting={creatingBot}
          onOpenChange={closeOnDismiss}
          onCreate={(input) => void handleCreateBot(input)}
        />
      ) : null}
      {open === "group" ? (
        <NewGroupDialog
          open
          bots={bots}
          onOpenChange={closeOnDismiss}
          onCreate={(input) => void handleCreateGroup(input)}
        />
      ) : null}
    </>
  );
}
