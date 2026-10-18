/**
 * Settings → Group chats by project on iPhone: one SwiftUI checkmark list,
 * like a choice list in iOS Settings, with each option explained in place.
 *
 * @module features/settings/SettingsProjectGroupingRouteScreen
 */
import type { SidebarProjectGroupingMode } from "@akeru/contracts";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Button, HStack, Image, Section, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { accessibilityValue, disabled, font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import { AsyncResult } from "effect/unstable/reactivity";
import { useState } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import {
  mobileProjectGroupingModePatch,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping";
import { SettingsFormHost } from "./components/SettingsFormHost.ios";

export function SettingsProjectGroupingRouteScreen() {
  const { t } = useMobileI18n();
  const accent = String(useThemeColor("--color-primary"));
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomSet(updateMobilePreferencesAtom);
  const ready = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  // Saving marks preferences as loading again; rows stay enabled so they never flash gray.
  const [loaded, setLoaded] = useState(ready);
  if (ready && !loaded) setLoaded(true);
  const selectedMode = AsyncResult.isSuccess(preferencesResult)
    ? resolveMobileProjectGroupingSettings(preferencesResult.value).sidebarProjectGroupingMode
    : null;
  const options: ReadonlyArray<{
    readonly mode: SidebarProjectGroupingMode;
    readonly label: string;
    readonly description: string;
  }> = [
    {
      mode: "repository",
      label: t("Same repository"),
      description: t(
        "Projects from the same Git repository show as one, even on different computers.",
      ),
    },
    {
      mode: "repository_path",
      label: t("Same repository and folder"),
      description: t("Like Same repository, but each folder inside a repository stays separate."),
    },
    {
      mode: "separate",
      label: t("Every folder separately"),
      description: t("Each project folder shows on its own."),
    },
  ];

  return (
    <SettingsFormHost>
      <Section
        title={t("Default grouping")}
        footer={
          <Text>{t("Decides which projects count as one when chats are grouped by project.")}</Text>
        }
      >
        {options.map((option) => {
          const selected = selectedMode === option.mode;
          return (
            <Button
              key={option.mode}
              onPress={() => {
                if (!selected) savePreferences(mobileProjectGroupingModePatch(option.mode));
              }}
              modifiers={[
                disabled(!loaded),
                ...(selected ? [accessibilityValue(t("Selected"))] : []),
              ]}
            >
              <HStack spacing={12}>
                <VStack alignment="leading" spacing={2}>
                  <Text modifiers={[foregroundStyle("primary")]}>{option.label}</Text>
                  <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                    {option.description}
                  </Text>
                </VStack>
                <Spacer />
                {selected ? <Image systemName="checkmark" size={15} color={accent} /> : null}
              </HStack>
            </Button>
          );
        })}
      </Section>
    </SettingsFormHost>
  );
}
