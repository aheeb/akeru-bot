/**
 * New group, as a native SwiftUI sheet: a name, then the bots to invite with
 * checkmarks like the Clock app's Repeat list. The first bot picked leads.
 *
 * @module features/home/NewGroupSheet
 */
import type { BotId, OrchestrationBot } from "@akeru/contracts";
import {
  Button,
  HStack,
  Image,
  Section,
  Spacer,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/swift-ui";
import { font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";

import { NativeSheet } from "../../native/NativeSheet";
import { DetailsFormHost } from "../bots/chatDetailsForm.ios";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import type { NewGroupSheetProps } from "./NewGroupSheet.types";

export const NATIVE_NEW_GROUP = true;

export function NewGroupSheet(props: NewGroupSheetProps) {
  const { t } = useMobileI18n();
  const [session, setSession] = useState(0);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<BotId>>([]);
  const [creating, setCreating] = useState(false);
  const [wasVisible, setWasVisible] = useState(props.visible);
  // Every opening starts blank; the form remounts so its native fields reset too.
  if (props.visible !== wasVisible) {
    setWasVisible(props.visible);
    if (props.visible) {
      setSession((value) => value + 1);
      setName("");
      setPicked([]);
    }
  }
  const canCreate = name.trim().length > 0 && picked.length >= 2 && !creating;
  const create = () => {
    if (!canCreate) return;
    setCreating(true);
    void props.onCreate({ name: name.trim(), botIds: picked }).finally(() => setCreating(false));
  };
  return (
    <NativeSheet
      visible={props.visible}
      title={t("New group")}
      cancelLabel={t("Cancel")}
      onCancel={props.onClose}
      confirm={{ label: t("Create"), disabled: !canCreate, onPress: create }}
    >
      <NewGroupForm
        key={session}
        bots={props.bots}
        picked={picked}
        onNameChange={setName}
        onPickedChange={setPicked}
      />
    </NativeSheet>
  );
}

function NewGroupForm(props: {
  readonly bots: ReadonlyArray<OrchestrationBot>;
  readonly picked: ReadonlyArray<BotId>;
  readonly onNameChange: (name: string) => void;
  readonly onPickedChange: (picked: ReadonlyArray<BotId>) => void;
}) {
  const { t } = useMobileI18n();
  const accent = String(useThemeColor("--color-primary"));
  const nameState = useNativeState("");
  const { picked } = props;
  const setName = props.onNameChange;
  const toggle = (bot: OrchestrationBot) =>
    props.onPickedChange(
      picked.includes(bot.id) ? picked.filter((id) => id !== bot.id) : [...picked, bot.id],
    );
  return (
    <DetailsFormHost>
      <Section title={t("Name")}>
        <TextField
          text={nameState}
          autoFocus
          placeholder={t("Weekend planning")}
          onTextChange={setName}
        />
      </Section>
      <Section
        title={t("Bots")}
        footer={
          <Text>{t("Pick at least two. The first bot you pick leads and answers first.")}</Text>
        }
      >
        {props.bots.map((bot) => {
          const order = picked.indexOf(bot.id);
          return (
            <Button key={bot.id} onPress={() => toggle(bot)}>
              <HStack spacing={8}>
                <Text modifiers={[foregroundStyle("primary")]}>{bot.name}</Text>
                {order === 0 ? (
                  <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                    {t("Leads")}
                  </Text>
                ) : null}
                <Spacer />
                {order >= 0 ? <Image systemName="checkmark" size={15} color={accent} /> : null}
              </HStack>
            </Button>
          );
        })}
      </Section>
    </DetailsFormHost>
  );
}
