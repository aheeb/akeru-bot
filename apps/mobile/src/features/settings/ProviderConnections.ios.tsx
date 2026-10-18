/**
 * Provider connections on iPhone, as a SwiftUI form: one section per provider
 * account with its access status and actions. Signing in and entering an API
 * key open native sheets; device-code sign-in shows the code to copy while it
 * waits for approval in the browser.
 *
 * @module features/settings/ProviderConnections
 */
import {
  providerAccessGuide,
  providerAccessModelNames,
} from "@akeru/client-runtime/provider-access";
import { providerSupportsBaseUrl, providerUsesApiKey } from "@akeru/client-runtime/provider-auth";
import type { EnvironmentId, SubscriptionProviderId } from "@akeru/contracts";
import {
  Button,
  HStack,
  LabeledContent,
  SecureField,
  Section,
  Spacer,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  autocorrectionDisabled,
  disabled,
  font,
  foregroundStyle,
  keyboardType,
  lineLimit,
  onSubmit,
  submitLabel,
  textContentType,
  textInputAutocapitalization,
  textSelection,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { Alert, PlatformColor } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { NativeSheet } from "../../native/NativeSheet";
import { ProviderAccessSummary } from "./ProviderAccessSummary.ios";
import {
  providerAccountLabel,
  providerActionLabels,
  providerNextStep,
  providerSignInLabel,
} from "./settingsCopy";
import { FormNote, LoadingRow, StatusFormHost } from "./statusForm.ios";
import { useProviderConnections, type ProviderConnectionEntry } from "./useProviderConnections";

const SYSTEM_BLUE = PlatformColor("systemBlue");

const CODE_INPUT = [textInputAutocapitalization("never"), autocorrectionDisabled()];

export function ProviderConnections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const connections = useProviderConnections(environmentId);
  const { query, flow, keyProvider, busy, error } = connections;
  // Every opening starts with fresh native fields.
  const [session, setSession] = useState(0);
  const sheetOpen = flow !== null || keyProvider !== null;
  const [wasOpen, setWasOpen] = useState(sheetOpen);
  if (sheetOpen !== wasOpen) {
    setWasOpen(sheetOpen);
    if (sheetOpen) setSession((value) => value + 1);
  }
  const sheetTitle = t("Connect {provider}", { provider: connections.activeLabel ?? "" });

  const confirmDisconnect = (entry: ProviderConnectionEntry) =>
    Alert.alert(
      t("Disconnect {provider}?", { provider: entry.provider.label }),
      t("Bots that use {provider} stop answering until you connect it again.", {
        provider: entry.provider.label,
      }),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Disconnect"),
          style: "destructive",
          onPress: () =>
            void connections.runAction(entry.provider.id, "disconnect", entry.instanceId),
        },
      ],
    );

  return (
    <>
      <StatusFormHost>
        {query.data === null && query.error ? (
          <Section footer={<Text>{t("Check that this computer is online, then try again.")}</Text>}>
            <FormNote tone="error" text={t("Couldn't load provider connections.")} />
            <Button systemImage="arrow.clockwise" label={t("Try again")} onPress={query.refresh} />
          </Section>
        ) : null}
        {query.data === null && !query.error ? (
          <Section>
            <LoadingRow label={t("Loading connections…")} />
          </Section>
        ) : null}
        {error && !sheetOpen ? (
          <Section>
            <FormNote tone="error" text={error} />
          </Section>
        ) : null}
        {query.data !== null
          ? connections.entries.map((entry) => (
              <ProviderSection
                key={`${entry.provider.id}:${entry.instanceId ?? "default"}`}
                entry={entry}
                models={providerAccessModelNames(connections.serverProviders, entry.provider.id)}
                busy={busy}
                loading={query.isPending}
                onConnect={() => void connections.connect(entry.provider.id, entry.instanceId)}
                onApiKey={() => connections.openKey(entry.provider.id, entry.instanceId)}
                onCheck={() =>
                  void connections.runAction(entry.provider.id, "test", entry.instanceId)
                }
                onDisconnect={() => confirmDisconnect(entry)}
              />
            ))
          : null}
      </StatusFormHost>
      <NativeSheet
        visible={keyProvider !== null}
        title={sheetTitle}
        cancelLabel={t("Cancel")}
        onCancel={() => void connections.cancelLogin()}
        confirm={{
          label: busy ? t("Saving…") : t("Save"),
          disabled: busy || !connections.code.trim(),
          onPress: () => void connections.saveKey(),
        }}
      >
        {keyProvider ? (
          <ApiKeyForm
            key={session}
            provider={keyProvider}
            initialBaseUrl={connections.baseUrl}
            busy={busy}
            error={error}
            onChangeKey={connections.setCode}
            onChangeBaseUrl={connections.setBaseUrl}
            onSubmit={() => void connections.saveKey()}
          />
        ) : null}
      </NativeSheet>
      <NativeSheet
        visible={flow !== null}
        title={sheetTitle}
        cancelLabel={t("Cancel")}
        onCancel={() => void connections.cancelLogin()}
        confirm={
          flow?.completion === "paste"
            ? {
                label: t("Connect"),
                disabled: busy || !connections.code.trim(),
                onPress: () => void connections.finish(),
              }
            : null
        }
      >
        {flow ? (
          <SignInForm
            key={session}
            instructions={flow.instructions ?? null}
            url={flow.url ?? null}
            userCode={flow.userCode ?? null}
            pasteCode={flow.completion === "paste"}
            busy={busy}
            error={error}
            copyState={connections.copyState}
            onCopyCode={connections.copyCode}
            onOpenUrl={(url) => void connections.openUrl(url)}
            onChangeCode={connections.setCode}
            onSubmit={() => {
              if (connections.code.trim()) void connections.finish();
            }}
          />
        ) : null}
      </NativeSheet>
    </>
  );
}

function ProviderSection(props: {
  readonly entry: ProviderConnectionEntry;
  readonly models: ReadonlyArray<string>;
  readonly busy: boolean;
  readonly loading: boolean;
  readonly onConnect: () => void;
  readonly onApiKey: () => void;
  readonly onCheck: () => void;
  readonly onDisconnect: () => void;
}) {
  const { t } = useMobileI18n();
  const { provider, status, instanceId } = props.entry;
  const connected = status?.connected === true;
  const guide = providerAccessGuide(provider.id, status, { models: props.models, t });
  const labels = providerActionLabels(provider.id, status);
  const signIn = providerSignInLabel(status);
  // Actions read as tinted text, like iOS Settings; only Disconnect is red.
  const action = [tint(SYSTEM_BLUE)];
  return (
    <Section
      title={instanceId ? `${provider.label} · ${instanceId}` : provider.label}
      footer={
        guide ? (
          <Text>
            {t(providerNextStep(guide.state, providerUsesApiKey(status), guide.nextStep))}
          </Text>
        ) : undefined
      }
    >
      <ProviderAccessSummary
        provider={provider.id}
        status={status}
        models={props.models}
        connectionLabel={signIn ? t(signIn) : undefined}
        accountLabel={providerAccountLabel(status) ?? undefined}
      />
      {status?.baseUrl ? (
        <LabeledContent label={t("Server")}>
          <Text modifiers={[foregroundStyle("secondary"), textSelection(true), lineLimit(1)]}>
            {status.baseUrl}
          </Text>
        </LabeledContent>
      ) : null}
      <Button
        label={t(labels.connect)}
        onPress={props.onConnect}
        modifiers={[...action, disabled(props.busy || props.loading)]}
      />
      {labels.apiKey ? (
        <Button
          label={t(labels.apiKey)}
          onPress={props.onApiKey}
          modifiers={[...action, disabled(props.busy || props.loading)]}
        />
      ) : null}
      {connected ? (
        <Button
          label={t(labels.check)}
          onPress={props.onCheck}
          modifiers={[...action, disabled(props.busy)]}
        />
      ) : null}
      {connected ? (
        <Button
          role="destructive"
          label={t("Disconnect")}
          onPress={props.onDisconnect}
          modifiers={[disabled(props.busy)]}
        />
      ) : null}
    </Section>
  );
}

function ApiKeyForm(props: {
  readonly provider: SubscriptionProviderId;
  readonly initialBaseUrl: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onChangeKey: (key: string) => void;
  readonly onChangeBaseUrl: (url: string) => void;
  readonly onSubmit: () => void;
}) {
  const { t } = useMobileI18n();
  const key = useNativeState("");
  const baseUrl = useNativeState(props.initialBaseUrl);
  const supportsBaseUrl = providerSupportsBaseUrl(props.provider);
  return (
    <StatusFormHost>
      <Section
        title={t("API key")}
        footer={
          <Text>
            {`${
              supportsBaseUrl
                ? t("Your computer sends this key to the selected endpoint.")
                : t("Grok uses its default endpoint.")
            } ${t("API billing can be separate from your subscription.")}`}
          </Text>
        }
      >
        <SecureField
          text={key}
          placeholder={t("Paste your API key")}
          autoFocus
          onTextChange={props.onChangeKey}
          modifiers={[
            ...CODE_INPUT,
            textContentType("password"),
            accessibilityLabel(t("API key")),
            submitLabel("done"),
            onSubmit(props.onSubmit),
            disabled(props.busy),
          ]}
        />
      </Section>
      {supportsBaseUrl ? (
        <Section title={t("Base URL (optional)")}>
          <TextField
            text={baseUrl}
            placeholder={t("Provider default")}
            onTextChange={props.onChangeBaseUrl}
            modifiers={[
              ...CODE_INPUT,
              keyboardType("url"),
              accessibilityLabel(t("Base URL (optional)")),
              disabled(props.busy),
            ]}
          />
        </Section>
      ) : null}
      {props.busy ? (
        <Section>
          <LoadingRow label={t("Saving…")} />
        </Section>
      ) : null}
      {props.error ? (
        <Section>
          <FormNote tone="error" text={props.error} />
        </Section>
      ) : null}
    </StatusFormHost>
  );
}

function SignInForm(props: {
  readonly instructions: string | null;
  readonly url: string | null;
  readonly userCode: string | null;
  readonly pasteCode: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly copyState: "idle" | "copied" | "failed";
  readonly onCopyCode: () => void;
  readonly onOpenUrl: (url: string) => void;
  readonly onChangeCode: (code: string) => void;
  readonly onSubmit: () => void;
}) {
  const { t } = useMobileI18n();
  const code = useNativeState("");
  const { url } = props;
  return (
    <StatusFormHost>
      {props.userCode ? (
        <Section
          title={t("Sign-in code")}
          footer={
            props.copyState === "failed" ? (
              <Text>{t("Couldn't copy the code. Select it and copy it manually.")}</Text>
            ) : undefined
          }
        >
          <HStack>
            <Spacer />
            <Text
              modifiers={[
                font({ textStyle: "title", weight: "semibold", design: "monospaced" }),
                textSelection(true),
              ]}
            >
              {props.userCode}
            </Text>
            <Spacer />
          </HStack>
          <Button
            systemImage={props.copyState === "copied" ? "checkmark" : "doc.on.doc"}
            label={props.copyState === "copied" ? t("Code copied") : t("Copy code")}
            onPress={props.onCopyCode}
          />
        </Section>
      ) : null}
      <Section footer={props.instructions ? <Text>{props.instructions}</Text> : undefined}>
        {url ? (
          <Button
            systemImage="safari"
            label={t("Open sign-in")}
            onPress={() => props.onOpenUrl(url)}
          />
        ) : null}
        {props.pasteCode ? (
          <TextField
            text={code}
            placeholder={t("Paste the authorization code")}
            onTextChange={props.onChangeCode}
            modifiers={[
              ...CODE_INPUT,
              accessibilityLabel(t("Authorization code")),
              submitLabel("go"),
              onSubmit(props.onSubmit),
              disabled(props.busy),
            ]}
          />
        ) : !props.error ? (
          <LoadingRow label={t("Waiting for approval…")} />
        ) : null}
      </Section>
      {props.busy && props.pasteCode ? (
        <Section>
          <LoadingRow label={t("Connecting…")} />
        </Section>
      ) : null}
      {props.error ? (
        <Section>
          <FormNote tone="error" text={props.error} />
        </Section>
      ) : null}
    </StatusFormHost>
  );
}
