/**
 * New bot, as a native SwiftUI sheet like Grok Bot's dialog: the avatar shown
 * large as you shape it, the name, then the shape and color. The bot's job is
 * told in the chat that opens.
 *
 * @module features/home/NewBotSheet
 */
import type { BotAvatar } from "@akeru/contracts";
import { Section, Text, TextField, useNativeState } from "@expo/ui/swift-ui";
import { useState } from "react";

import { BotAvatarView, seededBlobAvatar } from "../../components/BotAvatarView";
import { useMobileI18n } from "../../lib/i18n";
import { NativeSheet } from "../../native/NativeSheet";
import { type BlobShape, BotAvatarSection } from "../bots/BotDetailsScreens.ios";
import { DetailsFormHost, DetailsHero } from "../bots/chatDetailsForm.ios";
import type { NewBotSheetProps } from "./NewBotSheet.types";

export const NATIVE_NEW_BOT = true;

function startingAvatar(): Extract<BotAvatar, { kind: "blob" }> {
  const seeded = seededBlobAvatar(`${Date.now()}-${Math.random()}`);
  return seeded.kind === "blob" ? seeded : { kind: "blob", shape: "pill", color: "#2E8EFF" };
}

export function NewBotSheet(props: NewBotSheetProps) {
  const { t } = useMobileI18n();
  const [session, setSession] = useState(0);
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState(startingAvatar);
  const [creating, setCreating] = useState(false);
  const [wasVisible, setWasVisible] = useState(props.visible);
  // Every opening starts fresh with a new avatar; the form remounts so its native field resets.
  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setSession((value) => value + 1);
      setName("");
      setAvatar(startingAvatar());
    }
  }
  const canCreate = name.trim().length > 0 && !creating;
  const create = () => {
    if (!canCreate) return;
    setCreating(true);
    void props.onCreate({ name: name.trim(), avatar }).finally(() => setCreating(false));
  };
  return (
    <NativeSheet
      visible={props.visible}
      title={t("New bot")}
      cancelLabel={t("Cancel")}
      onCancel={props.onClose}
      confirm={{ label: t("Create"), disabled: !canCreate, onPress: create }}
    >
      <NewBotForm
        key={session}
        name={name}
        avatar={avatar}
        onNameChange={setName}
        onAvatarChange={(next) => setAvatar((current) => ({ ...current, ...next }))}
      />
    </NativeSheet>
  );
}

function NewBotForm(props: {
  readonly name: string;
  readonly avatar: Extract<BotAvatar, { kind: "blob" }>;
  readonly onNameChange: (name: string) => void;
  readonly onAvatarChange: (next: Partial<{ shape: BlobShape; color: string }>) => void;
}) {
  const { t } = useMobileI18n();
  const nameState = useNativeState("");
  return (
    <DetailsFormHost>
      <Section>
        <DetailsHero
          avatar={<BotAvatarView avatar={props.avatar} size={84} />}
          avatarSize={84}
          title={props.name.trim() || t("New bot")}
        />
      </Section>
      <Section
        title={t("Name")}
        footer={<Text>{t("Tell it its job in the chat that opens.")}</Text>}
      >
        <TextField
          text={nameState}
          autoFocus
          placeholder={t("Name your bot")}
          onTextChange={props.onNameChange}
        />
      </Section>
      <BotAvatarSection
        shape={props.avatar.shape as BlobShape}
        color={props.avatar.color}
        onChange={props.onAvatarChange}
      />
    </DetailsFormHost>
  );
}
