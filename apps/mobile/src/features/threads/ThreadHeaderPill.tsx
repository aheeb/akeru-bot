import { GlassView } from "expo-glass-effect";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/AppText";
import { BotAvatarView, seededBlobAvatar } from "../../components/BotAvatarView";
import { GroupAvatarStack } from "../../components/GroupAvatarStack";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { ThreadIdentity } from "./threadIdentity";

const PILL_HEIGHT = 44;

/**
 * The bot or group a teammate chat is with, as the iOS header's centered
 * Liquid Glass pill: avatar and name, tapping opens the chat's details.
 */
export function ThreadHeaderPill(props: {
  readonly identity: ThreadIdentity | null;
  readonly avatarSeed: string;
  readonly name: string;
  readonly accessibilityHint: string;
  readonly onPress: (() => void) | null;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const bot = props.identity?.isGroup ? null : (props.identity?.bots[0] ?? null);
  const content = (
    <View
      className="flex-row items-center gap-2"
      style={{ height: PILL_HEIGHT, paddingLeft: 7, paddingRight: 16 }}
    >
      {props.identity?.isGroup ? (
        <GroupAvatarStack bots={props.identity.bots} seed={props.avatarSeed} size={30} />
      ) : (
        <BotAvatarView avatar={bot?.avatar ?? seededBlobAvatar(props.avatarSeed)} size={30} />
      )}
      <AppText
        className="shrink text-[17px] font-t3-bold text-foreground"
        numberOfLines={1}
        style={{ maxWidth: 200 }}
      >
        {props.name}
      </AppText>
    </View>
  );
  const surface = NATIVE_LIQUID_GLASS_SUPPORTED ? (
    <GlassView
      colorScheme={themeAppearance === "dark" ? "dark" : "light"}
      glassEffectStyle="regular"
      isInteractive={props.onPress !== null}
      // A light tint keeps the name legible over a bright bubble scrolling underneath.
      tintColor={themeAppearance === "dark" ? "rgba(38, 38, 40, 0.55)" : "rgba(255, 255, 255, 0.6)"}
      style={{ borderRadius: PILL_HEIGHT / 2, overflow: "hidden" }}
    >
      {content}
    </GlassView>
  ) : (
    <View
      className="rounded-full bg-card"
      style={{
        shadowColor: "#000000",
        shadowOffset: { height: 3, width: 0 },
        shadowOpacity: 0.08,
        shadowRadius: 8,
      }}
    >
      {content}
    </View>
  );
  if (props.onPress === null) return surface;
  return (
    <Pressable
      accessibilityHint={props.accessibilityHint}
      accessibilityLabel={props.name}
      accessibilityRole="button"
      hitSlop={4}
      onPress={props.onPress}
    >
      {surface}
    </Pressable>
  );
}
