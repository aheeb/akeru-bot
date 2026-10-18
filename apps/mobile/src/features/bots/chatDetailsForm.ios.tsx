/**
 * Shared SwiftUI pieces of the details sheet: the form host below the sheet's
 * navigation bar, the centered avatar header, and disclosure rows.
 *
 * @module features/bots/chatDetailsForm
 */
import {
  Button,
  Form,
  Host,
  HStack,
  Image,
  RNHostView,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowBackground,
  multilineTextAlignment,
  scrollDismissesKeyboard,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useHeaderHeight } from "@react-navigation/elements";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { View } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { useThemeColor } from "../../lib/useThemeColor";

type SystemImage = NonNullable<ComponentProps<typeof Image>["systemName"]>;
type FormModifiers = NonNullable<ComponentProps<typeof Form>["modifiers"]>;

/** Hosts a SwiftUI form; with liquid glass the bar is transparent, so content starts below it. */
export function DetailsFormHost(props: {
  readonly children: ReactNode;
  /** Extra form modifiers, such as pull to refresh. */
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

/** Avatar, name, and a secondary line, centered like a contact card. */
export function DetailsHero(props: {
  readonly avatar: ReactElement;
  readonly avatarSize: number;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly detail?: string | null;
}) {
  // No row background: the header sits on the sheet like a contact card's.
  return (
    <HStack modifiers={[listRowBackground("clear")]}>
      <Spacer />
      <VStack alignment="center" spacing={6}>
        <RNHostView matchContents>
          <View style={{ height: props.avatarSize, width: props.avatarSize }}>{props.avatar}</View>
        </RNHostView>
        <Text modifiers={[font({ textStyle: "title2", weight: "bold" }), lineLimit(2)]}>
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text modifiers={[font({ textStyle: "subheadline" }), foregroundStyle("secondary")]}>
            {props.subtitle}
          </Text>
        ) : null}
        {props.detail ? (
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle("secondary"),
              multilineTextAlignment("center"),
              lineLimit(4),
            ]}
          >
            {props.detail}
          </Text>
        ) : null}
      </VStack>
      <Spacer />
    </HStack>
  );
}

/** A row that pushes another screen: icon, label, and a chevron. */
export function DisclosureRow(props: {
  readonly systemImage: SystemImage;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Button onPress={props.onPress}>
      <HStack spacing={12}>
        {/* A fixed icon column keeps labels aligned, as in iOS Settings. */}
        <Image
          systemName={props.systemImage}
          size={17}
          color="secondary"
          modifiers={[frame({ width: 24 })]}
        />
        <Text modifiers={[foregroundStyle("primary")]}>{props.label}</Text>
        <Spacer />
        <Image systemName="chevron.right" size={13} color="secondary" />
      </HStack>
    </Button>
  );
}
