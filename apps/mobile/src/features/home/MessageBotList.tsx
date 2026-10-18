import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { BotAvatarView } from "../../components/BotAvatarView";
import { useMobileI18n } from "../../lib/i18n";
import { relativeTime } from "../../lib/time";
import { useThemeColor } from "../../lib/useThemeColor";
import type { MessageBotTarget } from "./message-bot-targets";
import type { MessageBotListProps } from "./MessageBotList.types";

/** Plain React Native rows for platforms without the SwiftUI form (Android). */
export function MessageBotList(props: MessageBotListProps) {
  const { t } = useMobileI18n();
  const iconColor = useThemeColor("--color-icon");
  const locked = props.busyKey !== null;
  const row = (target: MessageBotTarget) => {
    const preview = target.latestChat?.preview ?? (target.latestChat ? null : t("No chats yet"));
    const subtitle = [props.environmentLabelFor(target), preview].filter(Boolean).join(" · ");
    return (
      <View key={target.key} className="flex-row items-center gap-3 px-4 py-3">
        <Pressable
          accessibilityRole="button"
          className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
          disabled={locked}
          onPress={() => props.onOpen(target)}
        >
          {target.kind === "group" ? (
            <View className="size-9 items-center justify-center rounded-full bg-subtle">
              <SymbolView
                name="person.crop.circle"
                size={16}
                tintColor={iconColor}
                type="monochrome"
              />
            </View>
          ) : (
            <BotAvatarView avatar={target.avatar} size={36} />
          )}
          <View className="min-w-0 flex-1">
            <Text className="text-base font-t3-bold text-foreground" numberOfLines={1}>
              {target.name}
            </Text>
            {subtitle.length > 0 ? (
              <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          {target.latestChat ? (
            <Text className="text-xs text-foreground-muted">
              {relativeTime(target.latestChat.activityAt)}
            </Text>
          ) : null}
        </Pressable>
        {props.busyKey === target.key ? (
          <ActivityIndicator size="small" />
        ) : (
          <Pressable
            accessibilityLabel={t("New chat with {name}", { name: target.name })}
            accessibilityRole="button"
            disabled={locked}
            hitSlop={8}
            onPress={() => props.onNewChat(target)}
          >
            <SymbolView
              name="square.and.pencil"
              size={18}
              tintColor={iconColor}
              type="monochrome"
            />
          </Pressable>
        )}
      </View>
    );
  };
  const section = (title: string, targets: ReadonlyArray<MessageBotTarget>) =>
    targets.length === 0 ? null : (
      <View className="gap-1.5">
        <Text className="px-1 text-xs font-t3-bold uppercase text-foreground-muted">{title}</Text>
        <View className="overflow-hidden rounded-[20px] bg-card">{targets.map(row)}</View>
      </View>
    );
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-5 px-4 pb-10 pt-3">
      {props.bots.length === 0 && props.groups.length === 0 ? (
        <Text className="text-center text-sm text-foreground-muted">
          {t("No bots yet. Create one with New bot on the home screen.")}
        </Text>
      ) : null}
      {section(t("Bots"), props.bots)}
      {section(t("Groups"), props.groups)}
      {props.shareHint ? (
        <Text className="px-1 text-xs text-foreground-muted">{props.shareHint}</Text>
      ) : null}
    </ScrollView>
  );
}
