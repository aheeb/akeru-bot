import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/AppSymbol";
import { AppText as Text } from "../../../components/AppText";
import { useThemeColor } from "../../../lib/useThemeColor";
import type { LegalDocumentErrorProps } from "./LegalDocumentError.types";

/** The legal page could not load: say so plainly, then retry or open the browser. */
export function LegalDocumentError(props: LegalDocumentErrorProps) {
  const iconColor = useThemeColor("--color-icon");
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-sheet px-8">
      <SymbolView
        name="exclamationmark.triangle"
        size={32}
        tintColor={iconColor}
        type="monochrome"
        weight="regular"
      />
      <View className="items-center gap-2">
        <Text className="text-center font-t3-bold text-lg text-foreground">{props.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-muted">
          {props.message}
        </Text>
      </View>
      <View className="w-full max-w-[320px] gap-2">
        <Pressable
          accessibilityRole="button"
          onPress={props.onRetry}
          className="items-center rounded-xl bg-foreground px-4 py-3 active:opacity-80"
        >
          <Text className="font-t3-bold text-base text-sheet">{props.retryLabel}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="link"
          onPress={props.onOpenExternally}
          className="items-center rounded-xl px-4 py-3 active:bg-foreground/5"
        >
          <Text className="font-t3-medium text-base text-foreground-muted">
            {props.openExternallyLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
