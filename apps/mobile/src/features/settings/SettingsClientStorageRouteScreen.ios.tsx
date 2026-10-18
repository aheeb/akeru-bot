/**
 * Settings → Advanced → Storage on iPhone, as a SwiftUI form: what each
 * environment keeps offline on this iPhone, with Clear actions confirmed by
 * native action sheets, like Offload App in iPhone Storage.
 *
 * @module features/settings/SettingsClientStorageRouteScreen
 */
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  Button,
  ConfirmationDialog,
  ContentUnavailableView,
  HStack,
  Image,
  LabeledContent,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
} from "@expo/ui/swift-ui/modifiers";
import { AsyncResult } from "effect/unstable/reactivity";
import { useMemo, useState } from "react";

import { useMobileI18n } from "../../lib/i18n";
import {
  clearClientCacheAtom,
  clientCacheSummaryAtom,
  type EnvironmentClientCacheSummary,
} from "../../state/client-cache-state";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsCenteredHost, SettingsFormHost } from "./components/SettingsFormHost.ios";
import { formatBytes } from "./lib/formatBytes";

export function SettingsClientStorageRouteScreen() {
  const { t } = useMobileI18n();
  const summaryResult = useAtomValue(clientCacheSummaryAtom);
  const clearResult = useAtomValue(clearClientCacheAtom);
  const clearCache = useAtomSet(clearClientCacheAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const isClearing = clearResult.waiting;
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : null;
  const environmentLabel = (environment: EnvironmentClientCacheSummary) =>
    savedConnectionsById[environment.environmentId]?.environmentLabel ?? t("Removed computer");
  const environments = useMemo(
    () =>
      [...(summary?.environments ?? [])].sort((left, right) => {
        const leftLabel = savedConnectionsById[left.environmentId]?.environmentLabel ?? "";
        const rightLabel = savedConnectionsById[right.environmentId]?.environmentLabel ?? "";
        return leftLabel.localeCompare(rightLabel);
      }),
    [savedConnectionsById, summary?.environments],
  );

  if (AsyncResult.isFailure(summaryResult) || summary === null || environments.length === 0) {
    return (
      <SettingsCenteredHost>
        {AsyncResult.isFailure(summaryResult) ? (
          <ContentUnavailableView
            title={t("Storage unavailable")}
            systemImage="exclamationmark.triangle"
            description={t("Restart the app and try again.")}
          />
        ) : summary === null ? (
          <VStack spacing={12}>
            <ProgressView />
            <Text modifiers={[foregroundStyle("secondary")]}>{t("Inspecting cached data…")}</Text>
          </VStack>
        ) : (
          <ContentUnavailableView
            title={t("No cached data")}
            systemImage="externaldrive"
            description={t("Saved data appears here after you connect to a computer.")}
          />
        )}
      </SettingsCenteredHost>
    );
  }

  return (
    <SettingsFormHost>
      <Section
        title={t("Saved per computer")}
        footer={
          <Text>
            {t(
              "Chats and details each computer keeps on this iPhone, so they open quickly and work offline.",
            )}
          </Text>
        }
      >
        {environments.map((environment) => {
          const label = environmentLabel(environment);
          return (
            <HStack key={environment.environmentId} spacing={12}>
              <Image
                systemName="desktopcomputer"
                size={17}
                color="secondary"
                modifiers={[frame({ width: 24 })]}
              />
              <Text modifiers={[lineLimit(1)]}>{label}</Text>
              <Spacer />
              <Text modifiers={[foregroundStyle("secondary"), monospacedDigit()]}>
                {formatBytes(environment.payloadBytes)}
              </Text>
              <ConfirmClearButton
                label={t("Clear")}
                accessibility={t("Clear cache for {label}", { label })}
                title={t("Clear cache for {label}?", { label })}
                message={t(
                  "This removes offline chats, server metadata, and cached branches for this environment. The saved connection and credentials stay intact.",
                )}
                confirmLabel={t("Clear Cache")}
                disabled={isClearing}
                borderless
                onConfirm={() =>
                  clearCache({ type: "environment", environmentId: environment.environmentId })
                }
              />
            </HStack>
          );
        })}
      </Section>

      <Section
        footer={
          <Text>
            {t(
              "Clearing caches never removes environment connections, credentials, account data, or appearance preferences.",
            )}
          </Text>
        }
      >
        <LabeledContent label={t("Total")}>
          <Text modifiers={[foregroundStyle("secondary"), monospacedDigit()]}>
            {formatBytes(summary.payloadBytes)}
          </Text>
        </LabeledContent>
        {isClearing ? (
          <HStack spacing={12}>
            <ProgressView />
            <Text modifiers={[foregroundStyle("secondary")]}>{t("Clearing…")}</Text>
          </HStack>
        ) : (
          <ConfirmClearButton
            label={t("Clear All Caches")}
            title={t("Clear all client caches?")}
            message={t(
              "This removes offline data for every environment. Connections, credentials, account data, and app preferences stay intact.",
            )}
            confirmLabel={t("Clear All Caches")}
            disabled={summary.recordCount === 0}
            onConfirm={() => clearCache({ type: "all" })}
          />
        )}
        {AsyncResult.isFailure(clearResult) ? (
          <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("red")]}>
            {t("Client storage is temporarily unavailable. Try again after restarting the app.")}
          </Text>
        ) : null}
      </Section>
    </SettingsFormHost>
  );
}

/** A destructive button that asks first with a native action sheet. */
function ConfirmClearButton(props: {
  readonly label: string;
  readonly accessibility?: string;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly disabled: boolean;
  /** Borderless keeps an inline button to its own taps inside a row with other content. */
  readonly borderless?: boolean;
  readonly onConfirm: () => void;
}) {
  const { t } = useMobileI18n();
  const [presented, setPresented] = useState(false);
  return (
    <ConfirmationDialog
      title={props.title}
      titleVisibility="visible"
      isPresented={presented}
      onIsPresentedChange={setPresented}
    >
      <ConfirmationDialog.Trigger>
        <Button
          role="destructive"
          label={props.label}
          onPress={() => setPresented(true)}
          modifiers={[
            disabled(props.disabled),
            ...(props.borderless ? [buttonStyle("borderless")] : []),
            ...(props.accessibility ? [accessibilityLabel(props.accessibility)] : []),
          ]}
        />
      </ConfirmationDialog.Trigger>
      <ConfirmationDialog.Actions>
        <Button role="destructive" label={props.confirmLabel} onPress={props.onConfirm} />
        <Button role="cancel" label={t("Cancel")} />
      </ConfirmationDialog.Actions>
      <ConfirmationDialog.Message>
        <Text>{props.message}</Text>
      </ConfirmationDialog.Message>
    </ConfirmationDialog>
  );
}
