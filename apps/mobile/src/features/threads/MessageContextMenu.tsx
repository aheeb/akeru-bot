import {
  MESSAGE_REACTION_OPTIONS,
  reactionOptionFromEmoji,
} from "@akeru/client-runtime/message-reactions";
import type { MenuAction } from "@react-native-menu/menu";
import * as Haptics from "expo-haptics";
import { memo } from "react";

import { ControlPillMenu } from "../../components/ControlPill";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import type { MessageContextMenuProps } from "./MessageContextMenu.types";

const REACT_ACTION_PREFIX = "react:";

/** The Tapback-style symbol for each reaction, filled like Messages' row. */
const REACTION_SYMBOLS: Record<(typeof MESSAGE_REACTION_OPTIONS)[number], string> = {
  "👍": "hand.thumbsup.fill",
  "👎": "hand.thumbsdown.fill",
  "❤️": "heart.fill",
  "😂": "face.smiling.inverse",
  "🎉": "party.popper.fill",
  "😮": "exclamationmark.2",
};
const REACTION_SELECTED_COLOR = "#0A84FF";

/**
 * Long-press menu on a chat message, like Messages: the sent time as its
 * title, a compact row of reactions, Reply, and Copy. Replaces per-message
 * action rows so the chat stays quiet. Each action appears only when it can
 * run; with none, the child renders on its own.
 */
export const MessageContextMenu = memo(function MessageContextMenu(props: MessageContextMenuProps) {
  const { t } = useMobileI18n();
  // UIMenu tints SF Symbols black unless told otherwise, which vanishes in dark mode.
  const imageColor = String(useThemeColor("--color-foreground"));
  const actions: MenuAction[] = [
    // Reactions sit at the top like Messages' Tapback row. A row of small
    // elements holds at most four, so the six split into two even rows.
    ...(props.onChangeReaction
      ? [MESSAGE_REACTION_OPTIONS.slice(0, 3), MESSAGE_REACTION_OPTIONS.slice(3)].map(
          (row, index): MenuAction => ({
            id: `react-row-${index}`,
            title: "",
            displayInline: true,
            preferredElementSize: "small",
            subactions: row.map(
              (option): MenuAction => ({
                id: `${REACT_ACTION_PREFIX}${option}`,
                title: option,
                // UIKit lays small elements out in a row only when they have icons.
                image: REACTION_SYMBOLS[option],
                imageColor: props.selected === option ? REACTION_SELECTED_COLOR : imageColor,
                state: props.selected === option ? "on" : "off",
              }),
            ),
          }),
        )
      : []),
    ...(props.onReply
      ? [{ id: "reply", title: t("Reply"), image: "arrowshape.turn.up.left", imageColor }]
      : []),
    ...(props.copyText.trim().length > 0
      ? [{ id: "copy", title: t("Copy"), image: "doc.on.doc", imageColor }]
      : []),
  ];
  if (actions.length === 0) return props.children;
  return (
    <ControlPillMenu
      title={props.title}
      actions={actions}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => {
        const id = nativeEvent.event;
        if (id === "reply") {
          void Haptics.selectionAsync();
          props.onReply?.();
        } else if (id === "copy") {
          copyTextWithHaptic(props.copyText);
        } else if (id.startsWith(REACT_ACTION_PREFIX)) {
          const option = reactionOptionFromEmoji(id.slice(REACT_ACTION_PREFIX.length));
          if (option) props.onChangeReaction?.(props.selected === option ? null : option);
        }
      }}
    >
      {props.children}
    </ControlPillMenu>
  );
});
