import { NavigationContainer, NavigationIndependentTree } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { Modal, Platform } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { useMobileNavigationTheme } from "../../lib/useMobileNavigationTheme";
import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { NativeHeaderToolbar, nativeHeaderScrollEdgeEffects } from "../../native/StackHeader";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ComputerViewerScreen, type ComputerViewerScreenProps } from "./ComputerViewerScreen";

const SCROLL_EDGE_EFFECTS = nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version);

type ComputerModalStackParams = { Computer: undefined };
const ComputerStack = createNativeStackNavigator<ComputerModalStackParams>();

/**
 * The computer viewer opened from a chat, as a page sheet with its own native
 * header. Swiping the sheet down is off so dragging on the screen scrolls the
 * computer; Done closes it, which hands control back to the bot.
 */
export function ComputerViewerModal(props: {
  readonly target: (ComputerViewerScreenProps & { readonly botName: string }) | null;
  readonly onClose: () => void;
}) {
  return (
    <Modal
      visible={props.target !== null}
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal={false}
      onRequestClose={props.onClose}
    >
      {props.target ? (
        <ComputerModalNavigator target={props.target} onClose={props.onClose} />
      ) : null}
    </Modal>
  );
}

function ComputerModalNavigator(props: {
  readonly target: ComputerViewerScreenProps & { readonly botName: string };
  readonly onClose: () => void;
}) {
  const { t } = useMobileI18n();
  const { themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme(themeAppearance);
  const solidSheetBackground = String(useThemeColor("--color-sheet-solid"));
  const foreground = String(useThemeColor("--color-foreground"));
  const { target, onClose } = props;

  return (
    <NavigationIndependentTree>
      <NavigationContainer theme={navigationTheme}>
        <ComputerStack.Navigator
          screenOptions={{
            contentStyle: { backgroundColor: solidSheetBackground },
            headerShadowVisible: false,
            headerStyle: {
              backgroundColor: NATIVE_LIQUID_GLASS_SUPPORTED ? "transparent" : solidSheetBackground,
            },
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerTintColor: foreground,
            headerTitleStyle: { fontSize: 17, fontWeight: "700" },
            scrollEdgeEffects: NATIVE_LIQUID_GLASS_SUPPORTED ? SCROLL_EDGE_EFFECTS : undefined,
          }}
        >
          <ComputerStack.Screen
            name="Computer"
            options={{ title: t("{name}'s computer", { name: target.botName }) }}
          >
            {() => (
              <>
                <NativeHeaderToolbar placement="right">
                  <NativeHeaderToolbar.Button label={t("Done")} onPress={onClose} />
                </NativeHeaderToolbar>
                <ComputerViewerScreen
                  environmentId={target.environmentId}
                  threadId={target.threadId}
                  botId={target.botId}
                />
              </>
            )}
          </ComputerStack.Screen>
        </ComputerStack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}
