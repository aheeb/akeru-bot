/**
 * The "Message a bot" list as a native SwiftUI form: one row per bot or
 * group with its latest message and activity, and a compose button that
 * starts a fresh chat with it.
 *
 * @module features/home/MessageBotList
 */
import {
  Button,
  Form,
  Host,
  HStack,
  Image,
  ProgressView,
  RNHostView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  shapes,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { View } from "react-native";

import { BotAvatarView, seededBlobAvatar } from "../../components/BotAvatarView";
import { GroupAvatarStack } from "../../components/GroupAvatarStack";
import { useMobileI18n } from "../../lib/i18n";
import { relativeTime } from "../../lib/time";
import { useThemeColor } from "../../lib/useThemeColor";
import type { MessageBotTarget } from "./message-bot-targets";
import type { MessageBotListProps } from "./MessageBotList.types";

function TargetRow(props: {
  readonly target: MessageBotTarget;
  readonly environmentLabel: string | null;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly accent: string;
  readonly onOpen: () => void;
  readonly onNewChat: () => void;
}) {
  const { t } = useMobileI18n();
  const { target } = props;
  const preview = target.latestChat?.preview ?? (target.latestChat ? null : t("No chats yet"));
  const subtitle = [props.environmentLabel, preview].filter(Boolean).join(" · ");
  return (
    <HStack spacing={12}>
      <Button onPress={props.onOpen} modifiers={[buttonStyle("plain"), disabled(props.locked)]}>
        <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
          {/* A fixed-size React Native avatar: the same blob as everywhere else in the app. */}
          <RNHostView matchContents>
            <View style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
              {target.kind === "group" ? (
                <GroupAvatarStack bots={target.members} seed={target.key} size={24} />
              ) : (
                <BotAvatarView avatar={target.avatar ?? seededBlobAvatar(target.key)} size={36} />
              )}
            </View>
          </RNHostView>
          <VStack alignment="leading" spacing={2}>
            <HStack spacing={6}>
              <Text modifiers={[font({ weight: "semibold" }), lineLimit(1)]}>{target.name}</Text>
              <Spacer />
              {target.latestChat ? (
                <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                  {relativeTime(target.latestChat.activityAt)}
                </Text>
              ) : null}
            </HStack>
            {subtitle.length > 0 ? (
              <Text
                modifiers={[
                  font({ textStyle: "subheadline" }),
                  foregroundStyle("secondary"),
                  lineLimit(1),
                ]}
              >
                {subtitle}
              </Text>
            ) : null}
          </VStack>
        </HStack>
      </Button>
      {props.busy ? (
        <ProgressView />
      ) : (
        <Button
          onPress={props.onNewChat}
          modifiers={[
            buttonStyle("borderless"),
            disabled(props.locked),
            accessibilityLabel(t("New chat with {name}", { name: target.name })),
          ]}
        >
          <Image systemName="square.and.pencil" size={18} color={props.accent} />
        </Button>
      )}
    </HStack>
  );
}

export function MessageBotList(props: MessageBotListProps) {
  const { t } = useMobileI18n();
  const accent = String(useThemeColor("--color-primary"));
  const locked = props.busyKey !== null;
  const row = (target: MessageBotTarget) => (
    <TargetRow
      key={target.key}
      target={target}
      environmentLabel={props.environmentLabelFor(target)}
      busy={props.busyKey === target.key}
      locked={locked}
      accent={accent}
      onOpen={() => props.onOpen(target)}
      onNewChat={() => props.onNewChat(target)}
    />
  );
  const empty = props.bots.length === 0 && props.groups.length === 0;
  const hint = props.shareHint ? <Text>{props.shareHint}</Text> : undefined;
  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[tint(accent)]}>
        {empty ? (
          <Section footer={hint}>
            <Text modifiers={[foregroundStyle("secondary")]}>
              {t("No bots yet. Create one with New bot on the home screen.")}
            </Text>
          </Section>
        ) : null}
        {props.bots.length > 0 ? (
          <Section title={t("Bots")} footer={props.groups.length === 0 ? hint : undefined}>
            {props.bots.map(row)}
          </Section>
        ) : null}
        {props.groups.length > 0 ? (
          <Section title={t("Groups")} footer={hint}>
            {props.groups.map(row)}
          </Section>
        ) : null}
      </Form>
    </Host>
  );
}
