/**
 * Image generation on iPhone: reads the environment's image settings and
 * provider statuses, and lets the user turn a provider on or off, check it,
 * or jump to Provider connections to connect it.
 *
 * @module features/settings/ImageGenerationSummary
 */
import { imageProviderTogglePatch } from "@akeru/client-runtime/image-generation";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ImageGenerationSettings,
  type ImageProviderId,
} from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useState } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ImageGenerationSummaryView } from "./ImageGenerationSummaryView.ios";
import { settingsCommandError } from "./statusTone";

export function ImageGenerationSummary({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const saved =
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId))?.imageGeneration ??
    DEFAULT_SERVER_SETTINGS.imageGeneration;
  // A switch flips at once; the saved settings replace this when the server answers.
  const [optimistic, setOptimistic] = useState<{
    readonly base: ImageGenerationSettings;
    readonly next: ImageGenerationSettings;
  } | null>(null);
  const settings = optimistic?.base === saved ? optimistic.next : saved;
  const query = useEnvironmentQuery(serverEnvironment.imageProviders({ environmentId, input: {} }));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const testProvider = useAtomCommand(serverEnvironment.testImageProvider, {
    reportFailure: false,
  });
  const [checking, setChecking] = useState<ImageProviderId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (provider: ImageProviderId, enabled: boolean) => {
    setError(null);
    const patch = imageProviderTogglePatch(settings, provider, enabled);
    setOptimistic({ base: saved, next: { ...settings, ...patch } });
    const result = await updateSettings({
      environmentId,
      input: { patch: { imageGeneration: patch } },
    });
    if (result._tag === "Failure") {
      setOptimistic(null);
      setError(
        settingsCommandError(
          squashAtomCommandFailure(result),
          t,
          t("Could not save image generation settings."),
        ),
      );
    }
  };

  const check = async (provider: ImageProviderId) => {
    setChecking(provider);
    setError(null);
    const result = await testProvider({ environmentId, input: { provider } });
    setChecking(null);
    if (result._tag === "Failure") {
      setError(settingsCommandError(squashAtomCommandFailure(result), t, t("The request failed.")));
    }
    query.refresh();
  };

  return (
    <ImageGenerationSummaryView
      settings={settings}
      query={query}
      onRetry={query.refresh}
      error={error}
      checking={checking}
      onToggle={(provider, enabled) => void toggle(provider, enabled)}
      onCheck={(provider) => void check(provider)}
      onOpenProviders={() =>
        navigation.dispatch(
          StackActions.push("SettingsProviderHealth", { environmentId, target: "providers" }),
        )
      }
    />
  );
}
