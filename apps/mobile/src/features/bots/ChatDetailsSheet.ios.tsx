/**
 * Bot and group details, opened from the chat header: a page sheet with its
 * own native stack so Edit profile, Memory, and Routines push inside it the
 * way Contacts pushes from a contact card.
 *
 * @module features/bots/ChatDetailsSheet
 */
import { NavigationContainer, NavigationIndependentTree } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useMemo, useState } from "react";
import { Modal, Platform } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { useMobileNavigationTheme } from "../../lib/useMobileNavigationTheme";
import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { nativeHeaderScrollEdgeEffects } from "../../native/StackHeader";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadMemoryScreen } from "../threads/ThreadMemoryScreen";
import {
  ThreadRoutineDetailScreen,
  ThreadRoutineEditScreen,
  ThreadRoutinesScreen,
} from "../threads/ThreadRoutinesScreen";
import { ThreadSettingsPickerPresentationContext } from "../threads/threadSettingsPresentation";
import {
  BotComputerDetailsScreen,
  BotComputerViewerScreen,
} from "../computer/BotComputerDetailsScreen.ios";
import { BotDetailsScreen, BotProfileEditScreen } from "./BotDetailsScreens.ios";
import { BotLibraryScreen } from "./BotLibraryScreen.ios";
import type { ChatDetailsSheetProps, ChatDetailsTarget } from "./ChatDetailsSheet.types";
import {
  ChatDetailsOpenMessageContext,
  ChatDetailsTargetContext,
  type ChatDetailsStackParams,
} from "./chatDetailsNavigation";
import { GroupDetailsScreen } from "./GroupDetailsScreen.ios";

export const NATIVE_CHAT_DETAILS = true;

const SCROLL_EDGE_EFFECTS = nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version);

const DetailsStack = createNativeStackNavigator<ChatDetailsStackParams>();

export function ChatDetailsSheet(props: ChatDetailsSheetProps) {
  // Keeps the last chat's details on screen while the sheet slides away, so
  // the modal's empty background never flashes during the dismissal.
  const [shown, setShown] = useState<ChatDetailsTarget | null>(props.target);
  if (props.target !== null && props.target !== shown) setShown(props.target);
  const sheetBackground = String(useThemeColor("--color-sheet-solid"));
  return (
    <Modal
      visible={props.target !== null}
      animationType="slide"
      presentationStyle="pageSheet"
      backdropColor={sheetBackground}
      onRequestClose={props.onClose}
      onDismiss={() => setShown(null)}
    >
      {shown ? (
        <ChatDetailsNavigator
          target={shown}
          onClose={props.onClose}
          onOpenMessage={props.onOpenMessage ?? null}
        />
      ) : null}
    </Modal>
  );
}

function ChatDetailsNavigator(props: {
  readonly target: ChatDetailsTarget;
  readonly onClose: () => void;
  readonly onOpenMessage: NonNullable<ChatDetailsSheetProps["onOpenMessage"]> | null;
}) {
  const { t } = useMobileI18n();
  const { themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme(themeAppearance);
  const solidSheetBackground = String(useThemeColor("--color-sheet-solid"));
  const foreground = String(useThemeColor("--color-foreground"));
  // Memory and Routines close "the sheet" through this context; here that is the modal.
  const presentation = useMemo(() => ({ onClose: props.onClose }), [props.onClose]);

  return (
    <ChatDetailsTargetContext.Provider value={props.target}>
      <ChatDetailsOpenMessageContext.Provider value={props.onOpenMessage}>
        <ThreadSettingsPickerPresentationContext.Provider value={presentation}>
          <NavigationIndependentTree>
            <NavigationContainer theme={navigationTheme}>
              <DetailsStack.Navigator
                initialRouteName={props.target.kind === "bot" ? "BotDetails" : "GroupDetails"}
                screenOptions={{
                  animation: "slide_from_right",
                  contentStyle: { backgroundColor: solidSheetBackground },
                  gestureEnabled: true,
                  headerBackButtonDisplayMode: "minimal",
                  headerBackTitle: "",
                  headerShadowVisible: false,
                  headerStyle: {
                    backgroundColor: NATIVE_LIQUID_GLASS_SUPPORTED
                      ? "transparent"
                      : solidSheetBackground,
                  },
                  headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
                  headerTintColor: foreground,
                  headerTitleStyle: { fontSize: 17, fontWeight: "700" },
                  scrollEdgeEffects: NATIVE_LIQUID_GLASS_SUPPORTED
                    ? SCROLL_EDGE_EFFECTS
                    : undefined,
                }}
              >
                <DetailsStack.Screen
                  name="BotDetails"
                  component={BotDetailsScreen}
                  options={{ headerBackVisible: false, title: t("Bot details") }}
                />
                <DetailsStack.Screen
                  name="BotProfileEdit"
                  component={BotProfileEditScreen}
                  options={{ title: t("Edit profile") }}
                />
                <DetailsStack.Screen
                  name="BotLibrary"
                  component={BotLibraryScreen}
                  options={{ title: t("Library") }}
                />
                <DetailsStack.Screen
                  name="BotComputer"
                  component={BotComputerDetailsScreen}
                  options={{ title: t("Computer") }}
                />
                <DetailsStack.Screen
                  name="BotComputerViewer"
                  component={BotComputerViewerScreen}
                  options={{ title: t("Computer") }}
                />
                <DetailsStack.Screen
                  name="GroupDetails"
                  component={GroupDetailsScreen}
                  options={{ headerBackVisible: false, title: t("Group details") }}
                />
                <DetailsStack.Screen
                  name="ThreadSettingsMemory"
                  component={ThreadMemoryScreen}
                  options={{ title: t("Memory") }}
                />
                <DetailsStack.Screen
                  name="ThreadSettingsRoutines"
                  component={ThreadRoutinesScreen}
                  options={{ title: t("Routines") }}
                />
                <DetailsStack.Screen
                  name="ThreadSettingsRoutineDetail"
                  component={ThreadRoutineDetailScreen}
                  options={{ title: t("Routine") }}
                />
                <DetailsStack.Screen
                  name="ThreadSettingsRoutineEdit"
                  component={ThreadRoutineEditScreen}
                  options={{ title: t("Edit routine") }}
                />
              </DetailsStack.Navigator>
            </NavigationContainer>
          </NavigationIndependentTree>
        </ThreadSettingsPickerPresentationContext.Provider>
      </ChatDetailsOpenMessageContext.Provider>
    </ChatDetailsTargetContext.Provider>
  );
}
