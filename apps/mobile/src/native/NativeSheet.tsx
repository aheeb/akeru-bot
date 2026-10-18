/**
 * A page sheet with a real navigation bar: a title, a glass ✕ on the left and
 * an optional prominent ✓ on the right, like Contacts or Calendar on iOS 26.
 * The content is usually a SwiftUI form. The last content stays mounted while
 * the sheet slides away, so its empty background never flashes on dismissal.
 *
 * @module native/NativeSheet
 */
import { NavigationContainer, NavigationIndependentTree } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createContext, type ReactNode, use, useLayoutEffect, useMemo, useState } from "react";
import { Modal, Platform } from "react-native";

import { pressHaptic } from "../components/PressableScale";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { withNativeGlassHeaderItem } from "../features/layout/native-glass-header-items";
import { useMobileNavigationTheme } from "../lib/useMobileNavigationTheme";
import { useThemeColor } from "../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "./native-glass";
import { nativeHeaderScrollEdgeEffects } from "./StackHeader";

const SCROLL_EDGE_EFFECTS = nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version);

export interface NativeSheetConfirm {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

interface NativeSheetContent {
  readonly title: string;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly confirm: NativeSheetConfirm | null;
  readonly children: ReactNode;
}

const SheetContentContext = createContext<NativeSheetContent | null>(null);
const SheetStack = createNativeStackNavigator();

export function NativeSheet(props: {
  readonly visible: boolean;
  readonly title: string;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly confirm?: NativeSheetConfirm | null;
  /** Off for sheets where dragging belongs to the content. */
  readonly allowSwipeDismissal?: boolean;
  readonly children: ReactNode;
}) {
  const sheetBackground = String(useThemeColor("--color-sheet-solid"));
  const confirm = props.confirm ?? null;
  const content = useMemo<NativeSheetContent>(
    () => ({
      title: props.title,
      cancelLabel: props.cancelLabel,
      onCancel: props.onCancel,
      confirm,
      children: props.children,
    }),
    [confirm, props.cancelLabel, props.children, props.onCancel, props.title],
  );
  const [shown, setShown] = useState<NativeSheetContent | null>(props.visible ? content : null);
  const current = props.visible ? content : shown;
  if (props.visible && shown === null) setShown(content);
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      backdropColor={sheetBackground}
      allowSwipeDismissal={props.allowSwipeDismissal ?? true}
      onRequestClose={props.onCancel}
      onDismiss={() => setShown(null)}
    >
      {current ? (
        <SheetContentContext.Provider value={current}>
          <SheetNavigator />
        </SheetContentContext.Provider>
      ) : null}
    </Modal>
  );
}

function SheetNavigator() {
  const { themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme(themeAppearance);
  const solidSheetBackground = String(useThemeColor("--color-sheet-solid"));
  const foreground = String(useThemeColor("--color-foreground"));
  return (
    <NavigationIndependentTree>
      <NavigationContainer theme={navigationTheme}>
        <SheetStack.Navigator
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
          <SheetStack.Screen name="Sheet" component={SheetScreen} />
        </SheetStack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}

function SheetScreen(props: { readonly navigation: { setOptions: (options: object) => void } }) {
  const content = use(SheetContentContext);
  const title = content?.title ?? "";
  const cancelLabel = content?.cancelLabel ?? "";
  const onCancel = content?.onCancel;
  const confirm = content?.confirm ?? null;
  const confirmLabel = confirm?.label;
  const confirmDisabled = confirm?.disabled === true;
  const onConfirm = confirm?.onPress;
  const options = useMemo(
    () => ({
      title,
      unstable_headerLeftItems: () => [
        withNativeGlassHeaderItem({
          type: "button" as const,
          label: "",
          accessibilityLabel: cancelLabel,
          icon: { type: "sfSymbol" as const, name: "xmark" as never },
          onPress: () => onCancel?.(),
        }),
      ],
      unstable_headerRightItems: () =>
        confirmLabel === undefined
          ? []
          : [
              withNativeGlassHeaderItem({
                type: "button" as const,
                label: "",
                accessibilityLabel: confirmLabel,
                icon: { type: "sfSymbol" as const, name: "checkmark" as never },
                disabled: confirmDisabled,
                variant: "prominent" as const,
                onPress: () => {
                  pressHaptic("medium");
                  onConfirm?.();
                },
              }),
            ],
    }),
    [cancelLabel, confirmDisabled, confirmLabel, onCancel, onConfirm, title],
  );
  // Before paint, so the bar never shows without its buttons.
  useLayoutEffect(() => props.navigation.setOptions(options), [options, props.navigation]);
  return <>{content?.children ?? null}</>;
}
