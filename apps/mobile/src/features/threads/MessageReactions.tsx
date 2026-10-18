/**
 * The reactions applied to a chat message, as chips under it. Your own chip
 * removes your reaction; adding one happens in `MessageContextMenu`.
 *
 * @module features/threads/MessageReactions
 */
import {
  type MessageReactionOption,
  reactionCounts,
} from "@akeru/client-runtime/message-reactions";
import type { OrchestrationMessageReaction } from "@akeru/contracts";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/AppText";
import { cn } from "../../lib/cn";
import { useMobileI18n } from "../../lib/i18n";

export const MessageReactionChips = memo(function MessageReactionChips(props: {
  readonly reactions: ReadonlyArray<OrchestrationMessageReaction> | undefined;
  readonly selected: MessageReactionOption | null;
  readonly align: "start" | "end";
  readonly onChange?: (next: MessageReactionOption | null) => void;
}) {
  const { t } = useMobileI18n();
  const counts = reactionCounts(props.reactions);
  if (counts.length === 0) return null;
  return (
    <View
      className={cn("mt-1.5 flex-row flex-wrap gap-1.5", props.align === "end" && "justify-end")}
    >
      {counts.map(({ emoji, count }) => {
        const mine = props.selected === emoji;
        const content = (
          <>
            <Text className="text-[15px] leading-[19px]">{emoji}</Text>
            {count > 1 ? (
              <Text className="font-t3-medium text-xs tabular-nums text-foreground-muted">
                {count}
              </Text>
            ) : null}
          </>
        );
        const className = cn(
          "min-h-7 flex-row items-center gap-1 rounded-full border px-2 py-0.5",
          mine ? "border-primary/40 bg-primary/10" : "border-border-subtle bg-subtle",
        );
        if (!mine || !props.onChange) {
          return (
            <View key={emoji} className={className} accessibilityLabel={`${emoji} ${count}`}>
              {content}
            </View>
          );
        }
        return (
          <Pressable
            key={emoji}
            accessibilityRole="button"
            accessibilityLabel={t("Remove your {emoji} reaction", { emoji })}
            hitSlop={4}
            onPress={() => props.onChange?.(null)}
            className={className}
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
});
