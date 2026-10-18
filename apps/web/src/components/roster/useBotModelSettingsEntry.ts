import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { registerComposerModelPicker } from "../../composerModelPickerRegistry";
import { resolveShortcutCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";

/**
 * A bot's model belongs to the bot, so a bot chat has no model picker at its
 * composer. Change model, from the command palette or its shortcut, opens the
 * bot's settings at the Model & usage section instead.
 */
export function useBotModelSettingsEntry(botId: string, enabled: boolean): void {
  const navigate = useNavigate();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  useEffect(() => {
    if (!enabled) return;
    const openModelSettings = () =>
      void navigate({ to: "/bots/$botId/settings", params: { botId }, hash: "model" });
    const unregister = registerComposerModelPicker({ openModelPicker: openModelSettings });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (resolveShortcutCommand(event, keybindings) !== "modelPicker.toggle") return;
      event.preventDefault();
      event.stopPropagation();
      openModelSettings();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unregister();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [botId, enabled, keybindings, navigate]);
}
