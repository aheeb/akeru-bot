/**
 * Image generation on iPhone, as a SwiftUI form: a switch per image provider,
 * its status in plain words, and what it can do. The default provider and
 * fallback order are shown here and changed in Settings on desktop or web.
 *
 * @module features/settings/ImageGenerationSummaryView
 */
import {
  IMAGE_PROVIDER_IDS,
  type ImageGenerationSettings,
  type ImageProviderId,
  type ImageProviderStatus,
} from "@akeru/contracts";
import {
  IMAGE_PROVIDER_LABELS,
  effectiveDefaultProvider,
  effectiveFallbackOrder,
  isImageProviderEnabled,
} from "@akeru/client-runtime/image-generation";
import { Button, LabeledContent, Section, Text, Toggle } from "@expo/ui/swift-ui";
import { accessibilityLabel, disabled, foregroundStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { PlatformColor } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { relativeTime } from "../../lib/time";
import { imageProviderDetails, imageProviderStatusCopy } from "./settingsCopy";
import { DetailText, FormNote, StatusFormHost, StatusRow } from "./statusForm.ios";

const SYSTEM_BLUE = PlatformColor("systemBlue");

export interface ImageProvidersQueryView {
  readonly data: { readonly providers: ReadonlyArray<ImageProviderStatus> } | null;
  readonly error: string | null;
  readonly isPending: boolean;
}

export function ImageGenerationSummaryView({
  settings,
  query,
  onRetry,
  error,
  checking,
  onToggle,
  onCheck,
  onOpenProviders,
}: {
  readonly settings: ImageGenerationSettings;
  readonly query: ImageProvidersQueryView;
  readonly onRetry: () => void;
  readonly error: string | null;
  /** The provider whose health check is running, if any. */
  readonly checking: ImageProviderId | null;
  readonly onToggle: (provider: ImageProviderId, enabled: boolean) => void;
  readonly onCheck: (provider: ImageProviderId) => void;
  readonly onOpenProviders: () => void;
}) {
  const { t } = useMobileI18n();
  const ago = (iso: string) => t("{time} ago", { time: relativeTime(iso) });
  const statuses = new Map(query.data?.providers.map((status) => [status.provider, status]) ?? []);
  const loadFailed = query.data === null && query.error !== null;
  const defaultProvider = effectiveDefaultProvider(settings);
  const order = effectiveFallbackOrder(settings);

  return (
    <StatusFormHost>
      {loadFailed ? (
        <Section footer={<Text>{t("Check that this computer is online, then try again.")}</Text>}>
          <FormNote tone="error" text={t("Couldn't load image providers.")} />
          <Button
            label={t("Try again")}
            onPress={onRetry}
            modifiers={[tint(SYSTEM_BLUE), accessibilityLabel(t("Retry loading image providers"))]}
          />
        </Section>
      ) : null}
      {error ? (
        <Section>
          <FormNote tone="error" text={error} />
        </Section>
      ) : null}
      {IMAGE_PROVIDER_IDS.map((provider) => {
        const label = IMAGE_PROVIDER_LABELS[provider];
        const status = statuses.get(provider);
        const enabled = isImageProviderEnabled(settings, provider);
        const connected = status?.connected === true;
        const copy = imageProviderStatusCopy(status, enabled, loadFailed, t);
        return (
          <Section
            key={provider}
            title={label}
            footer={
              status?.repairAction ? (
                <Text>{t("Next step: {action}", { action: status.repairAction })}</Text>
              ) : status && !connected ? (
                <Text>
                  {t("Connect {provider} in Provider connections first.", { provider: label })}
                </Text>
              ) : undefined
            }
          >
            <Toggle
              label={t("Create images with {provider}", { provider: label })}
              isOn={enabled}
              onIsOnChange={(isOn) => onToggle(provider, isOn)}
              // Turning on needs a connected subscription; turning off always works.
              modifiers={[tint("green"), disabled(!enabled && !connected)]}
            />
            {/* Off or working needs no status row; the switch says it all. */}
            {copy ? (
              <StatusRow
                tone={copy.tone}
                busy={copy.busy || checking === provider}
                title={copy.title}
              />
            ) : checking === provider ? (
              <StatusRow tone="neutral" busy title={t("Checking…")} />
            ) : null}
            {enabled && status && connected
              ? imageProviderDetails(status, ago, t).map(([name, value]) => (
                  <LabeledContent key={name} label={name}>
                    <Text modifiers={[foregroundStyle("secondary")]}>{value}</Text>
                  </LabeledContent>
                ))
              : null}
            {enabled && status && connected && status.lastFailure ? (
              <DetailText
                label={t("Last failure {time}", { time: ago(status.lastFailure.at) })}
                value={status.lastFailure.message}
                tone="error"
              />
            ) : null}
            {connected && enabled ? (
              <Button
                label={t("Check connection")}
                onPress={() => onCheck(provider)}
                modifiers={[tint(SYSTEM_BLUE), disabled(checking !== null)]}
              />
            ) : null}
            {status && !connected ? (
              <Button
                label={t("Open Provider connections")}
                onPress={onOpenProviders}
                modifiers={[tint(SYSTEM_BLUE)]}
              />
            ) : null}
          </Section>
        );
      })}
      <Section
        title={t("Routing")}
        footer={
          <Text>{t("Change the default and fallback order in Settings on desktop or web.")}</Text>
        }
      >
        <LabeledContent label={t("Default provider")}>
          <Text modifiers={[foregroundStyle("secondary")]}>
            {defaultProvider ? IMAGE_PROVIDER_LABELS[defaultProvider] : t("None enabled")}
          </Text>
        </LabeledContent>
        {order.length === 2 ? (
          <LabeledContent label={t("Fallback order")}>
            <Text modifiers={[foregroundStyle("secondary")]}>
              {order.map((id) => IMAGE_PROVIDER_LABELS[id]).join(" → ")}
            </Text>
          </LabeledContent>
        ) : null}
      </Section>
    </StatusFormHost>
  );
}
