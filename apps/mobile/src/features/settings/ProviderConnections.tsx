import { useMobileI18n } from "../../lib/i18n";
import { Pressable, TextInput, View } from "react-native";
import type { EnvironmentId } from "@akeru/contracts";
import {
  providerConnectionLabel,
  providerUsesApiKey,
  providerSupportsBaseUrl,
} from "@akeru/client-runtime/provider-auth";
import { providerAccessModelNames } from "@akeru/client-runtime/provider-access";

import { AppText as Text } from "../../components/AppText";
import { ProviderAccessSummary } from "./ProviderAccessSummary";
import { SettingsSection } from "./components/SettingsSection";
import { useProviderConnections } from "./useProviderConnections";

function Action({
  label,
  disabled = false,
  onPress,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-11 justify-center rounded-xl bg-subtle px-3 py-2 ${disabled ? "opacity-50" : ""}`}
    >
      <Text className="text-sm font-t3-medium text-foreground">{label}</Text>
    </Pressable>
  );
}

export function ProviderConnections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const {
    query,
    serverProviders,
    entries,
    flow,
    keyProvider,
    activeProvider,
    activeLabel: label,
    code,
    setCode,
    baseUrl,
    setBaseUrl,
    busy,
    error,
    copyState,
    copyCode,
    openUrl,
    openKey,
    connect,
    saveKey,
    finish,
    cancelLogin,
    runAction,
  } = useProviderConnections(environmentId);

  return (
    <SettingsSection
      title={
        activeProvider
          ? t("Connect {provider}", { provider: label ?? "" })
          : t("Provider connections")
      }
      card
    >
      <View className="gap-3 p-4">
        {error || query.error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error ?? query.error}
          </Text>
        ) : null}
        {keyProvider ? (
          <>
            <Text className="text-sm font-t3-medium text-foreground">{t("API key")}</Text>
            <TextInput
              accessibilityLabel={t("API key")}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              value={code}
              editable={!busy}
              onChangeText={setCode}
              className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-foreground"
            />
            {providerSupportsBaseUrl(keyProvider) ? (
              <>
                <Text className="text-sm font-t3-medium text-foreground">
                  {t("Base URL (optional)")}
                </Text>
                <TextInput
                  accessibilityLabel={t("Base URL (optional)")}
                  placeholder={t("Provider default")}
                  keyboardType="url"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  value={baseUrl}
                  editable={!busy}
                  onChangeText={setBaseUrl}
                  className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-foreground"
                />
              </>
            ) : null}
            <Text className="text-sm text-foreground-muted">
              {providerSupportsBaseUrl(keyProvider)
                ? t("The environment sends this key to the selected endpoint.")
                : t("Grok uses its default endpoint.")}{" "}
              {t("API billing can be separate from your subscription.")}
            </Text>
            <View className="flex-row gap-2">
              <Action
                label={busy ? t("Saving…") : t("Save")}
                disabled={busy || !code.trim()}
                onPress={() => void saveKey()}
              />
              <Action label={t("Cancel")} disabled={busy} onPress={() => void cancelLogin()} />
            </View>
          </>
        ) : flow ? (
          <>
            {flow.instructions ? (
              <Text className="text-sm text-foreground-muted">{flow.instructions}</Text>
            ) : null}
            {flow.url ? (
              <Action label={t("Open sign-in")} onPress={() => void openUrl(flow.url)} />
            ) : null}
            {flow.userCode ? (
              <>
                <Text selectable className="text-lg font-t3-medium text-foreground">
                  {flow.userCode}
                </Text>
                <Action
                  label={copyState === "copied" ? t("Code copied") : t("Copy code")}
                  onPress={copyCode}
                />
                {copyState === "failed" ? (
                  <Text accessibilityRole="alert" className="text-sm text-foreground-muted">
                    {t("Couldn't copy the code. Select it and copy it manually.")}
                  </Text>
                ) : null}
              </>
            ) : null}
            {flow.completion === "paste" ? (
              <>
                <TextInput
                  accessibilityLabel={t("Authorization code")}
                  placeholder={t("Paste the authorization code")}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={code}
                  editable={!busy}
                  onChangeText={setCode}
                  className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-foreground"
                />
                <Action
                  label={t("Connect")}
                  disabled={busy || !code.trim()}
                  onPress={() => void finish()}
                />
              </>
            ) : !error ? (
              <Text className="text-sm text-foreground-muted">{t("Waiting for approval…")}</Text>
            ) : null}
            <Action label={t("Cancel")} disabled={busy} onPress={() => void cancelLogin()} />
          </>
        ) : (
          <>
            {query.isPending ? (
              <Text className="text-sm text-foreground-muted">{t("Loading connections…")}</Text>
            ) : null}
            {entries.map(({ provider, status, instanceId }) => {
              const apiKey = providerUsesApiKey(status);
              return (
                <View
                  key={`${provider.id}:${instanceId ?? "default"}`}
                  className="gap-2 border-b border-border-subtle py-3"
                >
                  <Text className="text-base font-t3-medium text-foreground">
                    {provider.label}
                    {instanceId ? ` · ${instanceId}` : ""}
                  </Text>
                  <Text className="text-sm text-foreground-muted">
                    {status ? t(providerConnectionLabel(status)) : t("Status unavailable")}
                  </Text>
                  {status?.baseUrl ? (
                    <Text selectable className="text-sm text-foreground-muted">
                      {status.baseUrl}
                    </Text>
                  ) : null}
                  <ProviderAccessSummary
                    provider={provider.id}
                    status={status}
                    models={providerAccessModelNames(serverProviders, provider.id)}
                  />
                  <View className="flex-row flex-wrap gap-2">
                    <Action
                      label={
                        status?.connected
                          ? apiKey && provider.id !== "opencode-go"
                            ? t("Use OAuth")
                            : t("Reconnect")
                          : t("Connect")
                      }
                      disabled={busy || query.isPending}
                      onPress={() => void connect(provider.id, instanceId)}
                    />
                    {provider.id !== "opencode-go" ? (
                      <Action
                        label={apiKey ? t("Reconnect key") : t("API key")}
                        disabled={busy || query.isPending}
                        onPress={() => openKey(provider.id, instanceId)}
                      />
                    ) : null}
                    {status?.connected ? (
                      <>
                        <Action
                          label={apiKey ? t("Check key") : t("Check OAuth")}
                          disabled={busy}
                          onPress={() => void runAction(provider.id, "test", instanceId)}
                        />
                        <Action
                          label={t("Disconnect")}
                          disabled={busy}
                          onPress={() => void runAction(provider.id, "disconnect", instanceId)}
                        />
                      </>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </>
        )}
      </View>
    </SettingsSection>
  );
}
