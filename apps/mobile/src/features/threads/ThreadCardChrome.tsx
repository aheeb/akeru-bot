/**
 * The shared look of chat cards, kept quiet like Grok Bot's chat: a plain sheet
 * with a title, short "To …" lines and the text itself, and the actions under
 * the sheet: one solid pill for the main action, plain words for the rest.
 *
 * @module features/threads/ThreadCardChrome
 */
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { type SFSymbol, SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { PressableScale, pressHaptic } from "../../components/PressableScale";
import { cn } from "../../lib/cn";
import { useThemeColor } from "../../lib/useThemeColor";

/**
 * A card in the chat: the sheet, then `footer` (actions or the answered status)
 * under it, then `below`, such as reactions.
 */
export function CardSheet(props: {
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly below?: ReactNode;
}) {
  return (
    <View className="mb-4" style={styles.card}>
      {/* No label on the sheet: on iOS it would merge the card into one element and hide its controls. */}
      <View className="gap-2 rounded-[18px] border-continuous border-foreground/10 bg-card px-4 py-3.5">
        {props.children}
      </View>
      {props.footer}
      {props.below}
    </View>
  );
}

/** The card's title, with an optional explanation under it and a trailing note such as "Edited". */
export function CardTitle(props: {
  readonly title: string;
  readonly body?: string | undefined;
  readonly badge?: string | null | undefined;
  readonly dimmed?: boolean;
}) {
  const body = props.body?.trim();
  return (
    <View className="gap-1">
      <View className="flex-row items-baseline gap-2">
        <Text
          accessibilityRole="header"
          className={cn(
            "min-w-0 flex-1 font-t3-bold text-[16px] leading-[21px]",
            props.dimmed && "text-foreground-muted",
          )}
        >
          {props.title}
        </Text>
        {props.badge ? (
          <Text className="text-[13px] text-foreground-muted">{props.badge}</Text>
        ) : null}
      </View>
      {body ? (
        <Text className="text-[14px] leading-[19px] text-foreground-muted">{body}</Text>
      ) : null}
    </View>
  );
}

/** A short "To lena@example.com" line: the label muted, the value in the text color. */
export function CardKeyValue(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <View className="min-h-[22px] flex-row items-center gap-1.5">
      <Text className="text-[14px] text-foreground-muted" numberOfLines={1}>
        {props.label.replace(/[:：]\s*$/, "")}
      </Text>
      {props.children}
    </View>
  );
}

/** A full-width separator inside the sheet. */
export function CardDivider() {
  return <View className="my-1 bg-foreground/10" style={styles.hairline} />;
}

export type CardActionRole = "primary" | "secondary" | "destructive";

export interface CardActionItem {
  readonly key: string;
  readonly label: string;
  readonly role: CardActionRole;
  readonly pending: boolean;
  readonly disabled: boolean;
  /** Opens a page instead of answering, so it carries an outward arrow. */
  readonly link?: boolean;
  readonly onPress: () => void;
}

/**
 * The actions under the sheet: the leading action as a solid pill, the others as
 * plain words, and an optional trailing Edit. Pass actions leading first.
 */
export function CardActionBar(props: {
  readonly actions: ReadonlyArray<CardActionItem>;
  readonly edit?: { readonly label: string; readonly onPress: () => void } | undefined;
}) {
  const muted = String(useThemeColor("--color-foreground-muted"));
  if (props.actions.length === 0 && !props.edit) return null;
  const [leading, ...rest] = props.actions;
  return (
    <View className="mt-2.5 flex-row flex-wrap items-center gap-x-1 gap-y-1.5 px-0.5">
      {leading ? <CardPillButton action={leading} /> : null}
      {rest.map((action) => (
        <CardTextButton key={action.key} action={action} />
      ))}
      {props.edit ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.edit.label}
          hitSlop={8}
          onPress={() => {
            pressHaptic("selection");
            props.edit?.onPress();
          }}
          className="ml-auto h-9 flex-row items-center gap-1 px-1"
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
        >
          <SymbolView name="pencil" size={12} weight="medium" tintColor={muted} />
          <Text className="font-t3-medium text-[15px] text-foreground-muted">
            {props.edit.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function CardPillButton(props: { readonly action: CardActionItem }) {
  const { action } = props;
  const foreground = String(useThemeColor("--color-primary-foreground"));
  const inactive = action.disabled && !action.pending;
  return (
    <PressableScale
      accessibilityRole={action.link ? "link" : "button"}
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: action.disabled, busy: action.pending }}
      disabled={action.disabled}
      onPress={action.onPress}
      haptic="medium"
      pressedScale={0.94}
      className="h-9 min-w-[72px] flex-row items-center justify-center gap-1 rounded-full bg-primary px-4"
      style={inactive ? styles.inactive : undefined}
    >
      {action.pending ? (
        <ActivityIndicator size="small" color={foreground} />
      ) : (
        <>
          <Text
            numberOfLines={1}
            className={cn(
              "font-t3-bold text-[15px] text-primary-foreground",
              action.role === "destructive" && "text-danger-foreground",
            )}
          >
            {action.label}
          </Text>
          {action.link ? (
            <SymbolView name="arrow.up.right" size={10} weight="bold" tintColor={foreground} />
          ) : null}
        </>
      )}
    </PressableScale>
  );
}

function CardTextButton(props: { readonly action: CardActionItem }) {
  const { action } = props;
  const muted = String(useThemeColor("--color-foreground-muted"));
  const inactive = action.disabled && !action.pending;
  return (
    <Pressable
      accessibilityRole={action.link ? "link" : "button"}
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: action.disabled, busy: action.pending }}
      disabled={action.disabled}
      hitSlop={6}
      onPress={() => {
        pressHaptic("light");
        action.onPress();
      }}
      className="h-9 flex-row items-center gap-1 px-3"
      style={({ pressed }) => ({ opacity: inactive ? 0.4 : pressed ? 0.5 : 1 })}
    >
      {action.pending ? (
        <ActivityIndicator size="small" color={muted} />
      ) : (
        <>
          <Text
            numberOfLines={1}
            className={cn(
              "font-t3-medium text-[15px] text-foreground-muted",
              action.role === "destructive" && "text-danger-foreground",
            )}
          >
            {action.label}
          </Text>
          {action.link ? (
            <SymbolView name="arrow.up.right" size={10} weight="bold" tintColor={muted} />
          ) : null}
        </>
      )}
    </Pressable>
  );
}

export type CardStatusTone = "success" | "danger" | "muted";

/** The answered state under the sheet: a glyph, what happened, and when. */
export function CardStatus(props: {
  readonly symbol: SFSymbol;
  readonly tone: CardStatusTone;
  readonly label?: string | undefined;
  readonly timestampLabel: string;
}) {
  const mutedColor = String(useThemeColor("--color-foreground-muted"));
  const dangerColor = String(useThemeColor("--color-danger-foreground"));
  const tint = props.tone === "danger" ? dangerColor : mutedColor;
  return (
    <View className="mt-2 flex-row items-center gap-1.5 px-1.5">
      <SymbolView name={props.symbol} size={12} weight="semibold" tintColor={tint} />
      {props.label ? (
        <Text
          className={cn(
            "min-w-0 shrink font-t3-medium text-[13px] text-foreground-muted",
            props.tone === "danger" && "text-danger-foreground",
          )}
        >
          {props.label}
        </Text>
      ) : null}
      <Text className="text-[13px] tabular-nums text-foreground-muted">
        {props.label ? `· ${props.timestampLabel}` : props.timestampLabel}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // A touch narrower than a long reply, so a card reads as an object in the chat.
  card: { width: "92%", maxWidth: 520 },
  hairline: { height: StyleSheet.hairlineWidth },
  inactive: { opacity: 0.4 },
});
