import { useMobileI18n } from "../../lib/i18n";
import type { EnvironmentId } from "@akeru/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, Text as RNText, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/AppSymbol";
import { ControlPillMenu } from "../../components/ControlPill";
import { HOME_HORIZONTAL_INSET } from "../../lib/layoutMetrics";
import { useThemeColor } from "../../lib/useThemeColor";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { HomeConnectionPill } from "./HomeConnectionPill";
import { HomeGlassCircle, homeGlassPressedStyle } from "./HomeGlassCircle";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";

export type HomeHeaderEnvironment = HomeListFilterMenuEnvironment;

function checkedMenuState(checked: boolean) {
  return checked ? ("on" as const) : undefined;
}

/** Initials for the profile circle, derived from the environment scope. */
function profileInitials(label: string | null): string {
  const source = (label ?? "Akeru").trim();
  const parts = source.split(/[\s-_.]+/).filter((part) => /[a-z0-9]/i.test(part));
  if (parts.length >= 2) {
    return `${parts[0]![0]!}${parts[1]![0]!}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || "AK";
}

/**
 * Roster home header in the Grok messenger idiom: a glass profile circle on
 * the left (the environment filter, archive, and settings live in its menu) and glass search
 * + new-chat circles on the right. No title, brand, or quick links — the bot
 * list is the screen. Connection trouble shows as a small capsule between
 * them, only after it outlasts a brief reconnect.
 */
export function HomeHeader(props: {
  readonly environments: ReadonlyArray<HomeHeaderEnvironment>;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onOpenEnvironments: () => void;
  readonly onOpenArchive: () => void;
  readonly onOpenSettings: () => void;
  /** What "+" does when there is no bot menu: a new project chat on Android. */
  readonly onStartNewTask: () => void;
  /**
   * When set, "+" opens a menu: Message a bot (when given), New bot, and New
   * group (when given).
   */
  readonly onCreateBot?: () => void;
  readonly onCreateGroup?: () => void;
  readonly onMessageBot?: () => void;
}) {
  const { t } = useMobileI18n();
  const insets = useSafeAreaInsets();
  const iconColor = useThemeColor("--color-icon");
  const mutedColor = useThemeColor("--color-foreground-muted");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<TextInput>(null);
  const hasCustomListOptions = props.selectedEnvironmentId !== null;
  const selectedEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (props.environments.find(
          (environment) => environment.environmentId === props.selectedEnvironmentId,
        )?.label ?? null);
  const initials = profileInitials(
    selectedEnvironmentLabel ?? props.environments[0]?.label ?? null,
  );

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    // Focus after the input mounts.
    setTimeout(() => searchInputRef.current?.focus(), 50);
  }, []);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    props.onSearchQueryChange("");
  }, [props.onSearchQueryChange]);
  useHardwareKeyboardCommand("focusSearch", () => {
    openSearch();
    return true;
  });

  const menuActions = useMemo<MenuAction[]>(
    () => [
      // Filtering by computer only means something once more than one is connected.
      ...(props.environments.length < 2 && props.selectedEnvironmentId === null
        ? []
        : ([
            {
              id: "environment",
              title: t("Computer"),
              image: "desktopcomputer",
              subactions: [
                {
                  id: "environment:all",
                  title: t("All computers"),
                  state: checkedMenuState(props.selectedEnvironmentId === null),
                },
                ...props.environments.map((environment) => ({
                  id: `environment:${environment.environmentId}`,
                  title: environment.label,
                  state: checkedMenuState(
                    props.selectedEnvironmentId === environment.environmentId,
                  ),
                })),
              ],
            },
          ] satisfies MenuAction[])),
      { id: "archive", title: t("Archived chats"), image: "archivebox" },
      { id: "environments", title: t("Computers"), image: "server.rack" },
      { id: "settings", title: t("Settings"), image: "gearshape" },
    ],
    [props.environments, props.selectedEnvironmentId, t],
  );

  const handleMenuAction = useCallback(
    (event: { nativeEvent: { event: string } }) => {
      const id = event.nativeEvent.event;
      if (id === "archive") {
        props.onOpenArchive();
        return;
      }
      if (id === "environments") {
        props.onOpenEnvironments();
        return;
      }
      if (id === "settings") {
        props.onOpenSettings();
        return;
      }
      if (id === "environment:all") {
        props.onEnvironmentChange(null);
        return;
      }
      if (id.startsWith("environment:")) {
        const environmentId = id.slice("environment:".length);
        const environment = props.environments.find(
          (candidate) => candidate.environmentId === environmentId,
        );
        if (environment) {
          props.onEnvironmentChange(environment.environmentId);
        }
        return;
      }
    },
    [props],
  );

  return (
    <>
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <View
        className="bg-screen pb-2"
        style={{
          paddingHorizontal: HOME_HORIZONTAL_INSET,
          paddingTop: Math.max(insets.top, 12) + 4,
        }}
      >
        <View className="w-full max-w-[720px] self-center">
          <View className="flex-row items-center gap-3">
            <ControlPillMenu
              actions={menuActions}
              onPressAction={handleMenuAction}
              // With one environment there is nothing to filter between, so no title.
              title={
                props.environments.length < 2 && props.selectedEnvironmentId === null
                  ? ""
                  : (selectedEnvironmentLabel ?? t("All computers"))
              }
            >
              <Pressable
                accessibilityHint={t("Opens filters, archived chats, and settings")}
                accessibilityLabel={
                  hasCustomListOptions ? t("Menu, filters active") : t("Menu, no filters")
                }
                accessibilityRole="button"
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <HomeGlassCircle interactive={false}>
                  <RNText className="text-[15px] font-t3-bold tracking-[0.5px] text-foreground-secondary">
                    {initials}
                  </RNText>
                </HomeGlassCircle>
                {hasCustomListOptions ? (
                  <View className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-screen bg-blue-500" />
                ) : null}
              </Pressable>
            </ControlPillMenu>
            {/* No title, as in Grok: the middle stays empty unless the list is
                unusable, when a small status capsule takes it. */}
            <View className="min-w-0 flex-1 items-center">
              <HomeConnectionPill onPress={props.onOpenEnvironments} />
            </View>

            <Pressable
              accessibilityLabel={searchOpen ? t("Close search") : t("Search chats")}
              accessibilityRole="button"
              onPress={searchOpen ? closeSearch : openSearch}
              style={homeGlassPressedStyle}
            >
              <HomeGlassCircle>
                <SymbolView
                  name={searchOpen ? "xmark" : "magnifyingglass"}
                  size={18}
                  tintColor={iconColor}
                  type="monochrome"
                />
              </HomeGlassCircle>
            </Pressable>
            {props.onCreateBot ? (
              <ControlPillMenu
                actions={[
                  ...(props.onMessageBot
                    ? [
                        {
                          id: "message",
                          title: t("Message a bot…"),
                          image: "bubble.left.and.bubble.right",
                        },
                      ]
                    : []),
                  { id: "bot", title: t("New bot"), image: "person.crop.circle.badge.plus" },
                  ...(props.onCreateGroup
                    ? [{ id: "group", title: t("New group"), image: "person.3" }]
                    : []),
                ]}
                onPressAction={({ nativeEvent }) => {
                  const id = nativeEvent.event;
                  if (id === "message") props.onMessageBot?.();
                  else if (id === "bot") props.onCreateBot?.();
                  else if (id === "group") props.onCreateGroup?.();
                }}
              >
                <Pressable
                  accessibilityLabel={t("New chat")}
                  accessibilityRole="button"
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                >
                  <HomeGlassCircle interactive={false}>
                    <SymbolView name="plus" size={19} tintColor={iconColor} type="monochrome" />
                  </HomeGlassCircle>
                </Pressable>
              </ControlPillMenu>
            ) : (
              <Pressable
                accessibilityLabel={t("New chat")}
                accessibilityRole="button"
                onPress={props.onStartNewTask}
                style={homeGlassPressedStyle}
              >
                <HomeGlassCircle>
                  <SymbolView name="plus" size={19} tintColor={iconColor} type="monochrome" />
                </HomeGlassCircle>
              </Pressable>
            )}
          </View>

          {searchOpen ? (
            <View className="mt-3 h-11 flex-row items-center gap-2.5 rounded-full bg-subtle px-4">
              <SymbolView
                name="magnifyingglass"
                size={16}
                tintColor={mutedColor}
                type="monochrome"
              />
              <TextInput
                accessibilityLabel={t("Search chats")}
                autoCapitalize="none"
                autoCorrect={false}
                className="h-full flex-1 font-sans text-[16px] text-foreground"
                onChangeText={props.onSearchQueryChange}
                placeholder={t("Search")}
                placeholderTextColorClassName="accent-placeholder"
                ref={searchInputRef}
                returnKeyType="search"
                value={props.searchQuery}
              />
              {props.searchQuery.length > 0 ? (
                <Pressable
                  accessibilityLabel={t("Clear search")}
                  accessibilityRole="button"
                  hitSlop={10}
                  onPress={() => props.onSearchQueryChange("")}
                >
                  <SymbolView
                    name="xmark.circle.fill"
                    size={16}
                    tintColor={mutedColor}
                    type="monochrome"
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </>
  );
}
