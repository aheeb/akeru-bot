/**
 * Settings → Environments on iPhone, as a SwiftUI form: each Akeru Bot server
 * this device pairs with, with its connection status. Expanding one edits its
 * name and URL, reconnects it, or removes it from this device.
 *
 * @module features/settings/SettingsEnvironmentsRouteScreen
 */
import { translateConnectionStatus } from "@akeru/client-runtime/i18n";
import type { AtomCommandResult } from "@akeru/client-runtime/state/runtime";
import type { EnvironmentId } from "@akeru/contracts";
import {
  Button,
  ContentUnavailableView,
  DisclosureGroup,
  LabeledContent,
  Section,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/swift-ui";
import {
  autocorrectionDisabled,
  disabled,
  keyboardType,
  listRowBackground,
  multilineTextAlignment,
  textInputAutocapitalization,
} from "@expo/ui/swift-ui/modifiers";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/unstable/reactivity";
import { useState } from "react";
import { Alert } from "react-native";

import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { NativeHeaderToolbar } from "../../native/StackHeader";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { FormNote, StatusFormHost, StatusRow } from "./statusForm.ios";
import { environmentStatusTone } from "./statusTone";
import { useSettingsEnvironments } from "./useSettingsEnvironments";

type Translate = ReturnType<typeof useMobileI18n>["t"];

/** The one-word status a collapsed row shows; the reason appears when it expands. */
function shortStatus(environment: ConnectedEnvironmentSummary, t: Translate): string {
  return translateConnectionStatus(t, { phase: environment.connectionState });
}

export function SettingsEnvironmentsRouteScreen() {
  const { t } = useMobileI18n();
  const {
    environments,
    updateEnvironment,
    reconnectEnvironment,
    removeEnvironment,
    addEnvironment,
  } = useSettingsEnvironments();
  const [expandedId, setExpandedId] = useState<EnvironmentId | null>(null);
  const headerIconColor = useThemeColor("--color-icon");

  return (
    <>
      <NativeHeaderToolbar placement="right">
        <NativeHeaderToolbar.Button
          icon="plus"
          accessibilityLabel={t("Add computer")}
          onPress={addEnvironment}
          separateBackground
          tintColor={headerIconColor}
        />
      </NativeHeaderToolbar>
      <StatusFormHost>
        {environments.length === 0 ? (
          <Section>
            <ContentUnavailableView
              title={t("No computers yet")}
              systemImage="point.3.connected.trianglepath.dotted"
              description={t(
                "Pair this iPhone with Akeru Bot on your computer to chat with your bots from here.",
              )}
              modifiers={[listRowBackground("clear")]}
            />
          </Section>
        ) : (
          <Section
            footer={<Text>{t("Tap a computer to rename it, reconnect it, or remove it.")}</Text>}
          >
            {environments.map((environment) => (
              <EnvironmentRow
                key={environment.environmentId}
                environment={environment}
                expanded={expandedId === environment.environmentId}
                onExpandedChange={(expanded) =>
                  setExpandedId(expanded ? environment.environmentId : null)
                }
                onReconnect={reconnectEnvironment}
                onRemove={removeEnvironment}
                onUpdate={updateEnvironment}
              />
            ))}
          </Section>
        )}
        <Section>
          <Button systemImage="plus" label={t("Add Computer")} onPress={addEnvironment} />
        </Section>
      </StatusFormHost>
    </>
  );
}

function EnvironmentRow(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onRemove: (environmentId: EnvironmentId) => void;
  readonly onUpdate: (
    environmentId: EnvironmentId,
    updates: { readonly label: string; readonly displayUrl: string },
  ) => Promise<AtomCommandResult<unknown, unknown>>;
}) {
  const { environment } = props;
  const { t } = useMobileI18n();
  const [label, setLabel] = useState(environment.environmentLabel);
  const [url, setUrl] = useState(environment.displayUrl);
  const [saving, setSaving] = useState(false);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const labelState = useNativeState(environment.environmentLabel);
  const urlState = useNativeState(environment.displayUrl);
  const failed = environment.connectionError !== null;
  const detailedStatus = translateConnectionStatus(t, {
    phase: environment.connectionState,
    errorCode: environment.connectionErrorCode,
  });
  const changed =
    label.trim() !== environment.environmentLabel || url.trim() !== environment.displayUrl;
  const canSave = changed && label.trim().length > 0 && url.trim().length > 0 && !saving;
  const traceId = environment.connectionErrorTraceId;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const result = await props.onUpdate(environment.environmentId, {
      label: label.trim(),
      displayUrl: url.trim(),
    });
    setSaving(false);
    if (AsyncResult.isSuccess(result)) {
      props.onExpandedChange(false);
      return;
    }
    const error = Cause.squash(result.cause);
    Alert.alert(
      t("Could not update computer"),
      error instanceof Error ? error.message : t("The computer could not be updated."),
    );
  };

  return (
    <DisclosureGroup isExpanded={props.expanded} onIsExpandedChange={props.onExpandedChange}>
      <DisclosureGroup.Label>
        <StatusRow
          tone={environmentStatusTone(environment.connectionState)}
          title={environment.environmentLabel}
          subtitle={environment.displayUrl}
          value={shortStatus(environment, t)}
        />
      </DisclosureGroup.Label>
      {failed ? <FormNote tone="error" text={detailedStatus} /> : null}
      <LabeledContent label={t("Name")}>
        <TextField
          text={labelState}
          placeholder={t("My MacBook")}
          onTextChange={setLabel}
          modifiers={[multilineTextAlignment("trailing"), autocorrectionDisabled()]}
        />
      </LabeledContent>
      <LabeledContent label={t("URL")}>
        <TextField
          text={urlState}
          placeholder="192.168.1.100:8080"
          onTextChange={setUrl}
          modifiers={[
            multilineTextAlignment("trailing"),
            keyboardType("url"),
            textInputAutocapitalization("never"),
            autocorrectionDisabled(),
          ]}
        />
      </LabeledContent>
      <Button
        systemImage="checkmark"
        label={saving ? t("Saving…") : t("Save Changes")}
        onPress={() => void save()}
        modifiers={[disabled(!canSave)]}
      />
      <Button
        systemImage="arrow.clockwise"
        label={t("Reconnect")}
        onPress={() => props.onReconnect(environment.environmentId)}
      />
      {/* The raw error is for whoever helps debug the connection, so it stays folded away. */}
      {failed && environment.connectionError ? (
        <DisclosureGroup
          label={t("Advanced")}
          isExpanded={advancedExpanded}
          onIsExpandedChange={setAdvancedExpanded}
        >
          <Button
            systemImage="doc.on.doc"
            label={t("Copy Error Details")}
            onPress={() =>
              copyTextWithHaptic(
                traceId
                  ? `${environment.connectionError}\n${t("Trace ID:")} ${traceId}`
                  : (environment.connectionError ?? ""),
                { target: "connection-trace-id" },
              )
            }
          />
        </DisclosureGroup>
      ) : null}
      <Button
        role="destructive"
        systemImage="trash"
        label={t("Remove Computer")}
        onPress={() => props.onRemove(environment.environmentId)}
      />
    </DisclosureGroup>
  );
}
