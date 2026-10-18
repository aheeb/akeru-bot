/**
 * The legal page could not load, as a native SwiftUI empty state with the
 * retry as a prominent glass button and Safari as the way around it.
 *
 * @module features/settings/components/LegalDocumentError
 */
import { Button, ContentUnavailableView, Host, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  buttonStyle,
  controlSize,
  fixedSize,
  foregroundStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { useThemeColor } from "../../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import type { LegalDocumentErrorProps } from "./LegalDocumentError.types";

export function LegalDocumentError(props: LegalDocumentErrorProps) {
  // The theme's primary is white in dark mode, which would put the prominent
  // button's white label on a white fill; the primary-foreground pairs with it.
  const accent = String(useThemeColor("--color-primary"));
  const onAccent = String(useThemeColor("--color-primary-foreground"));
  const background = String(useThemeColor("--color-sheet"));
  return (
    <Host style={{ flex: 1, backgroundColor: background }}>
      <VStack spacing={12} modifiers={[tint(accent)]}>
        <Spacer />
        {/* Its natural height, so the buttons sit right under it in the middle. */}
        <ContentUnavailableView
          title={props.title}
          systemImage="wifi.exclamationmark"
          description={props.message}
          modifiers={[fixedSize({ vertical: true })]}
        />
        <Button
          onPress={props.onRetry}
          modifiers={[
            buttonStyle(NATIVE_LIQUID_GLASS_SUPPORTED ? "glassProminent" : "borderedProminent"),
            controlSize("large"),
          ]}
        >
          <Text modifiers={[foregroundStyle(onAccent)]}>{props.retryLabel}</Text>
        </Button>
        <Button
          label={props.openExternallyLabel}
          systemImage="arrow.up.right.square"
          onPress={props.onOpenExternally}
          modifiers={[buttonStyle("borderless")]}
        />
        <Spacer />
      </VStack>
    </Host>
  );
}
