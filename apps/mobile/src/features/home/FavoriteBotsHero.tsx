import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import type { MenuAction } from "@react-native-menu/menu";
import { memo, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { BotAvatarView, type BotAvatarState } from "../../components/BotAvatarView";
import { ControlPillMenu } from "../../components/ControlPill";
import { cn } from "../../lib/cn";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { prefetchThreadDetail } from "../../state/thread-prefetch";
import { useThreadUnread } from "../../state/use-thread-visits";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveThreadListV2Status } from "../threads/threadListV2";
import type { FavoriteBotHero } from "./favorite-bots";

/** iOS system orange for the favorite star, as Grok's pinned-bot badge. */
const STAR_BADGE_COLOR = "#FF9F0A";
const UNREAD_DOT_LIGHT = "#007AFF";
const UNREAD_DOT_DARK = "#0A84FF";

const SINGLE_AVATAR_SIZE = 88;
const ROW_AVATAR_SIZE = 72;
const ROW_ITEM_WIDTH = 84;

/**
 * Favorite bots pinned above the Home chat list, Grok-style. One favorite is
 * a large centered avatar with its name; several become a horizontally
 * scrolling row. A tap opens the bot's latest chat; a long press offers
 * Remove from Favorites, the way out of the row-menu Add to Favorites.
 */
export function FavoriteBotsHero(props: {
  readonly heroes: ReadonlyArray<FavoriteBotHero>;
  readonly onOpen: (hero: FavoriteBotHero) => void;
  readonly onRemove: (hero: FavoriteBotHero) => void;
}) {
  if (props.heroes.length === 0) return null;
  if (props.heroes.length === 1) {
    const hero = props.heroes[0]!;
    return (
      <View className="items-center pb-7 pt-5">
        <FavoriteBotHeroItem hero={hero} single onOpen={props.onOpen} onRemove={props.onRemove} />
      </View>
    );
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{
        flexGrow: 1,
        gap: 12,
        justifyContent: "center",
        paddingBottom: 22,
        paddingHorizontal: 16,
        paddingTop: 14,
      }}
    >
      {props.heroes.map((hero) => (
        <FavoriteBotHeroItem
          key={hero.key}
          hero={hero}
          single={false}
          onOpen={props.onOpen}
          onRemove={props.onRemove}
        />
      ))}
    </ScrollView>
  );
}

interface FavoriteBotHeroItemProps {
  readonly hero: FavoriteBotHero;
  readonly single: boolean;
  readonly onOpen: (hero: FavoriteBotHero) => void;
  readonly onRemove: (hero: FavoriteBotHero) => void;
}

const FavoriteBotHeroItem = memo(function FavoriteBotHeroItem(props: FavoriteBotHeroItemProps) {
  return props.hero.chat ? (
    <FavoriteBotHeroChatItem {...props} chat={props.hero.chat} />
  ) : (
    <FavoriteBotHeroView {...props} unread={false} avatarState="idle" online={false} />
  );
});

/** A favorite with a chat: reads the chat's unread and live state like its list row would. */
function FavoriteBotHeroChatItem(
  props: FavoriteBotHeroItemProps & { readonly chat: EnvironmentThreadShell },
) {
  const unread = useThreadUnread(props.chat);
  const status = resolveThreadListV2Status(props.chat);
  const avatarState: BotAvatarState =
    status === "working"
      ? "working"
      : status === "approval" || status === "input"
        ? "needs-you"
        : "idle";
  return (
    <FavoriteBotHeroView
      {...props}
      unread={unread}
      avatarState={avatarState}
      online={status === "working" || status === "approval" || status === "input"}
    />
  );
}

function FavoriteBotHeroView(
  props: FavoriteBotHeroItemProps & {
    readonly unread: boolean;
    readonly avatarState: BotAvatarState;
    readonly online: boolean;
  },
) {
  const { t } = useMobileI18n();
  const { themeAppearance } = useAppearancePreferences();
  const screenColor = useThemeColor("--color-screen");
  const { hero, single, onOpen, onRemove } = props;
  const heroChat = hero.chat;
  const avatarSize = single ? SINGLE_AVATAR_SIZE : ROW_AVATAR_SIZE;
  const badgeSize = single ? 28 : 24;
  const menuActions = useMemo<MenuAction[]>(
    () => [{ id: "unfavorite", title: t("Remove from Favorites"), image: "star.slash" }],
    [t],
  );
  return (
    <ControlPillMenu
      actions={menuActions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "unfavorite") onRemove(hero);
      }}
      shouldOpenOnLongPress
    >
      <Pressable
        accessibilityHint={t("Opens your chat with this bot")}
        accessibilityLabel={[props.unread ? t("Unread") : null, hero.bot.name]
          .filter((part): part is string => part !== null)
          .join(", ")}
        accessibilityRole="button"
        onPressIn={heroChat === null ? undefined : () => prefetchThreadDetail(heroChat)}
        onPress={() => onOpen(hero)}
        style={({ pressed }) => ({
          alignItems: "center",
          opacity: pressed ? 0.7 : 1,
          width: single ? undefined : ROW_ITEM_WIDTH,
        })}
      >
        <View>
          <BotAvatarView avatar={hero.bot.avatar} size={avatarSize} state={props.avatarState} />
          <View
            className="absolute items-center justify-center rounded-full"
            style={{
              backgroundColor: STAR_BADGE_COLOR,
              borderColor: screenColor,
              borderWidth: 3,
              bottom: single ? 2 : 0,
              height: badgeSize,
              right: single ? 2 : 0,
              width: badgeSize,
            }}
          >
            <SymbolView
              name="star.fill"
              size={single ? 12 : 10}
              tintColor="#FFFFFF"
              type="monochrome"
            />
          </View>
          {props.online ? (
            <View className="absolute right-0.5 top-0.5 size-3.5 rounded-full border-2 border-screen bg-green-500" />
          ) : null}
        </View>
        <View className="mt-2 max-w-full flex-row items-center gap-1.5">
          {props.unread ? (
            <View
              className="size-2 rounded-full"
              style={{
                backgroundColor: themeAppearance === "dark" ? UNREAD_DOT_DARK : UNREAD_DOT_LIGHT,
              }}
            />
          ) : null}
          <Text
            className={cn(
              "shrink",
              single ? "text-[17px]" : "text-[13px]",
              props.unread ? "font-t3-medium text-foreground" : "text-foreground-muted",
            )}
            numberOfLines={1}
          >
            {hero.bot.name}
          </Text>
        </View>
      </Pressable>
    </ControlPillMenu>
  );
}
