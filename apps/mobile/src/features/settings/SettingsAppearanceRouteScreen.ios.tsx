/**
 * Settings → Appearance on iPhone, as a SwiftUI form: the color scheme as a
 * segmented control, themes as checkmark rows with optional separate light and
 * dark choices, and a native text size slider over a live preview.
 *
 * @module features/settings/SettingsAppearanceRouteScreen
 */
import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Picker,
  Section,
  Slider,
  Spacer,
  Text,
} from "@expo/ui/swift-ui";
import {
  accessibilityHint,
  accessibilityLabel,
  accessibilityValue,
  disabled,
  font,
  foregroundStyle,
  frame,
  monospacedDigit,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import * as Haptics from "expo-haptics";
import { useState } from "react";

import {
  BASE_FONT_SIZE_STEP,
  MAX_BASE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
  resolveMarkdownFontSizes,
} from "../../lib/appearancePreferences";
import { useMobileI18n } from "../../lib/i18n";
import {
  getMobileThemePreviewColors,
  MOBILE_THEME_OPTIONS,
  type MobileThemeId,
  type MobileThemeMode,
} from "../../lib/mobileTheme";
import { useThemeColor } from "../../lib/useThemeColor";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsFormHost } from "./components/SettingsFormHost.ios";

/**
 * True once preferences have loaded. Saving briefly marks them as loading
 * again; controls stay enabled through that so they never flash gray.
 */
function usePreferencesLoaded(): boolean {
  const { isReady } = useAppearancePreferences();
  const [loaded, setLoaded] = useState(isReady);
  if (isReady && !loaded) setLoaded(true);
  return loaded;
}

export function SettingsAppearanceRouteScreen() {
  return (
    <SettingsFormHost>
      <ColorSchemeSection />
      <ThemeSections />
      <TextSizeSection />
    </SettingsFormHost>
  );
}

function ColorSchemeSection() {
  const { t } = useMobileI18n();
  const isReady = usePreferencesLoaded();
  const { setThemeMode, themeMode } = useAppearancePreferences();
  const modes: ReadonlyArray<{ readonly id: MobileThemeMode; readonly label: string }> = [
    { id: "system", label: t("System") },
    { id: "light", label: t("Light") },
    { id: "dark", label: t("Dark") },
  ];
  return (
    <Section
      title={t("Color scheme")}
      footer={<Text>{t("System follows your iPhone's light and dark setting.")}</Text>}
    >
      <Picker
        label={t("Color scheme")}
        selection={themeMode}
        onSelectionChange={(mode: string) => {
          const next = modes.find((entry) => entry.id === mode);
          if (next && next.id !== themeMode) setThemeMode(next.id);
        }}
        modifiers={[pickerStyle("segmented"), disabled(!isReady)]}
      >
        {modes.map((mode) => (
          <Text key={mode.id} modifiers={[tag(mode.id)]}>
            {mode.label}
          </Text>
        ))}
      </Picker>
    </Section>
  );
}

function ThemeSections() {
  const { t } = useMobileI18n();
  const accent = String(useThemeColor("--color-primary"));
  const isReady = usePreferencesLoaded();
  const { setThemeIdForAppearance, setThemeIdForBothAppearances, themeAppearance, themeIds } =
    useAppearancePreferences();
  const pickTheme = (appearance: "light" | "dark") => (value: string) => {
    const theme = MOBILE_THEME_OPTIONS.find((option) => option.id === value);
    if (theme && theme.id !== themeIds[appearance]) setThemeIdForAppearance(appearance, theme.id);
  };
  return (
    <>
      <Section
        title={t("Themes")}
        footer={<Text>{t("Tap a theme to use it in both light and dark mode.")}</Text>}
      >
        {MOBILE_THEME_OPTIONS.map((theme) => {
          const light = theme.id === themeIds.light;
          const dark = theme.id === themeIds.dark;
          const state =
            light && dark ? t("Light and dark") : light ? t("Light") : dark ? t("Dark") : null;
          return (
            <Button
              key={theme.id}
              onPress={() => setThemeIdForBothAppearances(theme.id)}
              modifiers={[
                disabled(!isReady),
                accessibilityLabel(t("{theme} theme", { theme: theme.label })),
                accessibilityHint(t("Sets both light and dark appearances")),
                ...(state ? [accessibilityValue(state)] : []),
              ]}
            >
              <HStack spacing={12}>
                <ThemeSwatch themeId={theme.id} appearance={themeAppearance} />
                <Text modifiers={[foregroundStyle("primary")]}>{theme.label}</Text>
                <Spacer />
                {light && dark ? (
                  <Image systemName="checkmark" size={15} color={accent} />
                ) : light || dark ? (
                  <HStack spacing={4}>
                    <Image systemName={light ? "sun.max" : "moon"} size={13} color="secondary" />
                    <Text
                      modifiers={[font({ textStyle: "subheadline" }), foregroundStyle("secondary")]}
                    >
                      {light ? t("Light") : t("Dark")}
                    </Text>
                  </HStack>
                ) : null}
              </HStack>
            </Button>
          );
        })}
      </Section>
      <Section
        title={t("Mix themes")}
        footer={<Text>{t("Use one theme in light mode and another in dark mode.")}</Text>}
      >
        <Picker
          label={t("Light mode")}
          systemImage="sun.max"
          selection={themeIds.light}
          onSelectionChange={pickTheme("light")}
          modifiers={[pickerStyle("menu"), disabled(!isReady)]}
        >
          {MOBILE_THEME_OPTIONS.map((theme) => (
            <Text key={theme.id} modifiers={[tag(theme.id)]}>
              {theme.label}
            </Text>
          ))}
        </Picker>
        <Picker
          label={t("Dark mode")}
          systemImage="moon"
          selection={themeIds.dark}
          onSelectionChange={pickTheme("dark")}
          modifiers={[pickerStyle("menu"), disabled(!isReady)]}
        >
          {MOBILE_THEME_OPTIONS.map((theme) => (
            <Text key={theme.id} modifiers={[tag(theme.id)]}>
              {theme.label}
            </Text>
          ))}
        </Picker>
      </Section>
    </>
  );
}

/** How colorful a #rrggbb color is, from 0 (gray) to 255; unknown formats count as gray. */
function colorfulness(color: string): number {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
  if (!match) return 0;
  const channels = match.slice(1).map((hex) => Number.parseInt(hex, 16));
  return Math.max(...channels) - Math.min(...channels);
}

/**
 * The theme's signature color, as the swatch iOS uses for accent choices.
 * Neutral themes keep a near-gray accent that vanishes on its own row, so the
 * swatch shows whichever of accent and action color is more colorful.
 */
function ThemeSwatch(props: {
  readonly themeId: MobileThemeId;
  readonly appearance: "light" | "dark";
}) {
  const colors = getMobileThemePreviewColors(props.themeId, props.appearance);
  const accent = String(colors.accent);
  const action = String(colors.messageAction);
  return (
    <Image
      systemName="circle.fill"
      size={22}
      color={colorfulness(action) > colorfulness(accent) ? action : accent}
      modifiers={[frame({ width: 24 })]}
    />
  );
}

function TextSizeSection() {
  const { t } = useMobileI18n();
  const isReady = usePreferencesLoaded();
  const { appearance, setBaseFontSize } = useAppearancePreferences();
  // A drag moves locally and saves once on release, so it writes one preference.
  // VoiceOver adjusts without a drag, so those steps save right away.
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState<number | null>(null);
  // Hold the released value until the saved preference catches up, so the thumb never jumps back.
  if (dragValue !== null && !dragging && appearance.baseFontSize === dragValue) setDragValue(null);
  const size = dragValue ?? appearance.baseFontSize;
  const sizes = resolveMarkdownFontSizes(size);
  const commit = (value: number) => {
    if (value !== appearance.baseFontSize) setBaseFontSize(value);
  };
  return (
    <Section
      title={t("Text")}
      footer={<Text>{t("Messages, labels, and headings scale with this size.")}</Text>}
    >
      <Text modifiers={[font({ size: sizes.m })]}>
        {t("The quick brown fox jumps over the lazy dog.")}
      </Text>
      <LabeledContent label={t("Text size")}>
        <Text modifiers={[foregroundStyle("secondary"), monospacedDigit()]}>
          {t("{size} pt", { size })}
        </Text>
      </LabeledContent>
      <Slider
        value={size}
        min={MIN_BASE_FONT_SIZE}
        max={MAX_BASE_FONT_SIZE}
        step={BASE_FONT_SIZE_STEP}
        label={<Text>{t("Text size")}</Text>}
        minimumValueLabel={<Image systemName="textformat.size.smaller" size={15} />}
        maximumValueLabel={<Image systemName="textformat.size.larger" size={22} />}
        onValueChange={(value) => {
          const next = Math.round(value);
          if (next === size) return;
          Haptics.selectionAsync().catch(() => undefined);
          setDragValue(next);
          if (!dragging) commit(next);
        }}
        onEditingChanged={(isEditing) => {
          setDragging(isEditing);
          if (!isEditing && dragValue !== null) commit(dragValue);
        }}
        modifiers={[disabled(!isReady)]}
      />
    </Section>
  );
}
