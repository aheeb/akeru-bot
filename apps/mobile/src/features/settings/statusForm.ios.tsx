/**
 * SwiftUI building blocks for the iPhone settings screens that report status:
 * Environments, Add Environment, Provider connections, Image generation, Bot
 * inbox, and Local execution. Statuses read like iOS Settings: a colored SF
 * Symbol, a plain label, and the detail in secondary text.
 *
 * @module features/settings/statusForm
 */
import { Form, Host, HStack, Image, ProgressView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  scrollDismissesKeyboard,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useHeaderHeight } from "@react-navigation/elements";
import type { ComponentProps, ReactNode } from "react";

import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import type { StatusTone } from "./statusTone";

type SystemImage = NonNullable<ComponentProps<typeof Image>["systemName"]>;
type FormModifiers = NonNullable<ComponentProps<typeof Form>["modifiers"]>;

const TONE_SYMBOL: Readonly<Record<StatusTone, SystemImage>> = {
  success: "checkmark.circle.fill",
  error: "xmark.circle.fill",
  warning: "exclamationmark.triangle.fill",
  pending: "clock.fill",
  neutral: "circle.dashed",
};

const TONE_COLOR: Readonly<Record<StatusTone, string>> = {
  success: "green",
  error: "red",
  warning: "orange",
  pending: "orange",
  neutral: "secondary",
};

/**
 * Hosts a settings form. With liquid glass the bar is transparent, so content
 * starts below it; without a header (a root form sheet) the height is zero.
 */
export function StatusFormHost(props: {
  readonly children: ReactNode;
  readonly modifiers?: FormModifiers;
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

/** The status symbol alone, sized for a row's leading icon column. */
export function StatusSymbol(props: { readonly tone: StatusTone; readonly busy?: boolean }) {
  // A spinner only while a check really runs; it stops when the status lands.
  if (props.busy) return <ProgressView modifiers={[frame({ width: 24 })]} />;
  return (
    <Image
      systemName={TONE_SYMBOL[props.tone]}
      size={17}
      color={TONE_COLOR[props.tone]}
      modifiers={[frame({ width: 24 })]}
    />
  );
}

/**
 * A status row: symbol, title with an optional subtitle, and a trailing value
 * in secondary text, like an account row in iOS Settings.
 */
export function StatusRow(props: {
  readonly tone: StatusTone;
  readonly busy?: boolean;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly value?: string | null;
}) {
  return (
    <HStack spacing={12}>
      <StatusSymbol tone={props.tone} busy={props.busy ?? false} />
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[lineLimit(1)]}>{props.title}</Text>
        {props.subtitle ? (
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle("secondary"),
              lineLimit(2),
            ]}
          >
            {props.subtitle}
          </Text>
        ) : null}
      </VStack>
      <Spacer />
      {props.value ? (
        <Text modifiers={[foregroundStyle("secondary"), lineLimit(1)]}>{props.value}</Text>
      ) : null}
    </HStack>
  );
}

/** A labeled block for values too long for a trailing value, such as a failure. */
export function DetailText(props: {
  readonly label: string;
  readonly value: string;
  readonly tone?: "primary" | "error";
}) {
  return (
    <VStack alignment="leading" spacing={3}>
      <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
        {props.label}
      </Text>
      <Text modifiers={[foregroundStyle(props.tone === "error" ? "red" : "primary")]}>
        {props.value}
      </Text>
    </VStack>
  );
}

const NOTE_COLOR = { error: "red", warning: "orange", secondary: "secondary" } as const;

/** A short line in a form row: red for a problem, orange for a caution, secondary for a hint. */
export function FormNote(props: {
  readonly text: string;
  readonly tone?: keyof typeof NOTE_COLOR;
}) {
  return (
    <Text
      modifiers={[
        font({ textStyle: "footnote" }),
        foregroundStyle(NOTE_COLOR[props.tone ?? "secondary"]),
      ]}
    >
      {props.text}
    </Text>
  );
}

/** A loading row: the system spinner and what is loading. */
export function LoadingRow(props: { readonly label: string }) {
  return (
    <HStack spacing={12}>
      <ProgressView />
      <Text modifiers={[foregroundStyle("secondary")]}>{props.label}</Text>
      <Spacer />
    </HStack>
  );
}
