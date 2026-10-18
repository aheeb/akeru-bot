/**
 * Settings → Mailboxes as a SwiftUI form, like Mail accounts in iOS Settings:
 * the connected mailboxes with their last check and an actions menu, and Add
 * Mailbox, which opens the connect form in a native sheet with ✕ and ✓.
 *
 * @module features/settings/RoutineMailboxesForm
 */
import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Menu,
  Picker,
  ProgressView,
  SecureField,
  Section,
  Spacer,
  SwipeActions,
  Text,
  TextField,
  useNativeState,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  autocorrectionDisabled,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  keyboardType,
  lineLimit,
  multilineTextAlignment,
  pickerStyle,
  tag,
  textContentType,
  textInputAutocapitalization,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";

import { NativeSheet } from "../../native/NativeSheet";
import { SettingsFormHost } from "./components/SettingsFormHost.ios";
import type { MailboxPresetChoice } from "./routineMailboxes.logic";
import type { RoutineMailboxesFormProps, RoutineMailboxRow } from "./RoutineMailboxesForm.types";

const TONE_COLOR = { success: "green", error: "red", secondary: "secondary" } as const;

const ADDRESS_INPUT = [
  keyboardType("email-address"),
  textInputAutocapitalization("never"),
  autocorrectionDisabled(),
];

export function RoutineMailboxesForm(props: RoutineMailboxesFormProps) {
  const { strings } = props;
  const [adding, setAdding] = useState(false);
  const [generation, setGeneration] = useState(props.formGeneration);
  // A successful connect empties the draft; the sheet closes with it.
  if (generation !== props.formGeneration) {
    setGeneration(props.formGeneration);
    setAdding(false);
  }
  const cancel = () => {
    setAdding(false);
    props.onResetConnect();
  };
  return (
    <>
      <SettingsFormHost>
        <Section
          title={strings.connectedTitle}
          footer={
            props.mailboxes !== null && props.mailboxes.length === 0 ? (
              <Text>{strings.emptyBody}</Text>
            ) : undefined
          }
        >
          {props.mailboxes === null ? (
            props.loadError ? (
              <HStack spacing={12}>
                <Image systemName="exclamationmark.triangle.fill" size={17} color="orange" />
                <Text modifiers={[foregroundStyle("secondary")]}>{props.loadError}</Text>
              </HStack>
            ) : (
              <HStack spacing={12}>
                <ProgressView />
                <Text modifiers={[foregroundStyle("secondary")]}>{strings.loading}</Text>
              </HStack>
            )
          ) : props.mailboxes.length === 0 ? (
            <Text modifiers={[foregroundStyle("secondary")]}>{strings.emptyTitle}</Text>
          ) : (
            props.mailboxes.map((mailbox) => (
              <MailboxRow
                key={mailbox.id}
                mailbox={mailbox}
                testLabel={strings.test}
                removeLabel={strings.remove}
                optionsLabel={strings.options(mailbox.name)}
              />
            ))
          )}
        </Section>
        <Section>
          <Button onPress={() => setAdding(true)}>
            <HStack spacing={12}>
              <Image systemName="plus" size={17} modifiers={[frame({ width: 24 })]} />
              <Text>{strings.addMailbox}</Text>
            </HStack>
          </Button>
        </Section>
      </SettingsFormHost>
      <NativeSheet
        visible={adding}
        title={strings.connectTitle}
        cancelLabel={strings.cancel}
        onCancel={cancel}
        confirm={{
          label: props.connecting ? strings.connecting : strings.connect,
          disabled: !props.canConnect || props.connecting,
          onPress: props.onConnect,
        }}
      >
        {/* Remounts after a connect or cancel so every field, the password included, starts empty. */}
        <ConnectForm key={props.formGeneration} {...props} />
      </NativeSheet>
    </>
  );
}

/** Name and last check, with Check and Remove in a menu and on swipe, like Mail. */
function MailboxRow(props: {
  readonly mailbox: RoutineMailboxRow;
  readonly testLabel: string;
  readonly removeLabel: string;
  readonly optionsLabel: string;
}) {
  const { mailbox } = props;
  return (
    <SwipeActions>
      <HStack spacing={12}>
        <Image
          systemName="envelope"
          size={17}
          color="secondary"
          modifiers={[frame({ width: 24 })]}
        />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[lineLimit(1)]}>{mailbox.name}</Text>
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle(TONE_COLOR[mailbox.status.tone]),
              lineLimit(3),
            ]}
          >
            {mailbox.status.text}
          </Text>
        </VStack>
        <Spacer />
        <Menu
          label={<Image systemName="ellipsis.circle" size={20} />}
          modifiers={[
            buttonStyle("borderless"),
            disabled(mailbox.busy),
            accessibilityLabel(props.optionsLabel),
          ]}
        >
          <Button label={props.testLabel} systemImage="arrow.clockwise" onPress={mailbox.onTest} />
          <Button
            role="destructive"
            label={props.removeLabel}
            systemImage="trash"
            onPress={mailbox.onRemove}
          />
        </Menu>
      </HStack>
      {/* Remove asks first, so it skips the destructive role that animates the row away. */}
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
        <Button
          label={props.removeLabel}
          systemImage="trash"
          onPress={mailbox.onRemove}
          modifiers={[tint("red"), disabled(mailbox.busy)]}
        />
        <Button
          label={props.testLabel}
          systemImage="arrow.clockwise"
          onPress={mailbox.onTest}
          modifiers={[tint("gray"), disabled(mailbox.busy)]}
        />
      </SwipeActions.Actions>
    </SwipeActions>
  );
}

function ConnectForm(props: RoutineMailboxesFormProps) {
  const { strings } = props;
  const address = useNativeState("");
  const password = useNativeState("");
  const name = useNativeState("");
  const host = useNativeState("");
  const port = useNativeState("993");
  return (
    <SettingsFormHost>
      <Section>
        <Picker
          label={strings.provider}
          systemImage="envelope"
          selection={props.preset}
          onSelectionChange={(value) => props.onChangePreset(value as MailboxPresetChoice)}
          modifiers={[pickerStyle("menu")]}
        >
          {props.presets.map((preset) => (
            <Text key={preset.value} modifiers={[tag(preset.value)]}>
              {preset.label}
            </Text>
          ))}
        </Picker>
        {props.preset === "other" ? (
          <LabeledContent label={strings.host}>
            <TextField
              text={host}
              placeholder="imap.example.com"
              onTextChange={props.onChangeHost}
              modifiers={[multilineTextAlignment("trailing"), ...ADDRESS_INPUT]}
            />
          </LabeledContent>
        ) : null}
        {props.preset === "other" ? (
          <LabeledContent label={strings.port}>
            <TextField
              text={port}
              placeholder="993"
              onTextChange={props.onChangePort}
              modifiers={[multilineTextAlignment("trailing"), keyboardType("numeric")]}
            />
          </LabeledContent>
        ) : null}
      </Section>
      <Section
        footer={
          <VStack alignment="leading" spacing={8}>
            <Text>{strings.help}</Text>
            <Text>{strings.tip}</Text>
          </VStack>
        }
      >
        <TextField
          text={address}
          autoFocus
          placeholder={strings.address}
          onTextChange={props.onChangeAddress}
          modifiers={[...ADDRESS_INPUT, textContentType("emailAddress")]}
        />
        <SecureField
          text={password}
          placeholder={strings.password}
          onTextChange={props.onChangePassword}
          modifiers={[textContentType("password")]}
        />
        <TextField text={name} placeholder={strings.name} onTextChange={props.onChangeName} />
      </Section>
      {props.connecting ? (
        <Section>
          <HStack spacing={12}>
            <ProgressView />
            <Text modifiers={[foregroundStyle("secondary")]}>{strings.connecting}</Text>
          </HStack>
        </Section>
      ) : null}
      {props.connectError ? (
        <Section>
          <HStack spacing={12}>
            <Image systemName="exclamationmark.triangle.fill" size={17} color="red" />
            <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("red")]}>
              {props.connectError}
            </Text>
          </HStack>
        </Section>
      ) : null}
    </SettingsFormHost>
  );
}
