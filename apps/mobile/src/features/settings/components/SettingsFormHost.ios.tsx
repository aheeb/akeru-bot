/**
 * The SwiftUI host for Settings screens on iPhone: an inset grouped form that
 * starts below the transparent glass bar, tinted with the theme's accent.
 *
 * @module features/settings/components/SettingsFormHost
 */
import { Form, Host, type CommonViewModifierProps } from "@expo/ui/swift-ui";
import { scrollDismissesKeyboard, tint } from "@expo/ui/swift-ui/modifiers";
import { useHeaderHeight } from "@react-navigation/elements";
import type { ReactNode } from "react";

import { useThemeColor } from "../../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";

export function SettingsFormHost(props: {
  readonly children: ReactNode;
  /** Extra form modifiers, such as `refreshable` for pull to refresh. */
  readonly modifiers?: CommonViewModifierProps["modifiers"];
}) {
  const headerHeight = useHeaderHeight();
  const accent = String(useThemeColor("--color-primary"));
  return (
    <Host style={{ flex: 1, paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0 }}>
      <Form
        modifiers={[
          scrollDismissesKeyboard("interactively"),
          tint(accent),
          ...(props.modifiers ?? []),
        ]}
      >
        {props.children}
      </Form>
    </Host>
  );
}

/**
 * A whole-screen state below the bar, such as an empty list or a failure,
 * centered like an empty Mail folder instead of sitting in a form row.
 */
export function SettingsCenteredHost(props: { readonly children: ReactNode }) {
  const headerHeight = useHeaderHeight();
  return (
    <Host style={{ flex: 1, paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0 }}>
      {props.children}
    </Host>
  );
}
