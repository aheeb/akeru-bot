/**
 * Settings → Usage on iPhone, as a SwiftUI form: each subscription's plan
 * windows as meters with how much is left and when it resets, then a row per
 * bot that opens what that bot used. Pull down to refresh.
 *
 * @module features/usage/UsageRouteScreen
 */
import type { EnvironmentId, UsagePlanWindow, UsageProviderPlanLimits } from "@akeru/contracts";
import { makeWindow } from "@akeru/shared/usageFormat";
import { useAtomValue } from "@effect/atom-react";
import {
  Button,
  ContentUnavailableView,
  Gauge,
  HStack,
  Image,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  monospacedDigit,
  refreshable,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useNavigation } from "@react-navigation/native";
import { useEffect, useState } from "react";

import { resolveBlobRendering } from "../../components/BotAvatarView";
import { useMobileI18n } from "../../lib/i18n";
import { environmentBotsAtom } from "../../state/bots";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import {
  SettingsCenteredHost,
  SettingsFormHost,
} from "../settings/components/SettingsFormHost.ios";
import { formatReset, planTitle, remainingPercent } from "./usagePlanPresentation";

export function UsageRouteScreen() {
  const { t } = useMobileI18n();
  const [usageWindow] = useState(() => makeWindow(30));
  const { merged, environments, isPending, isPartial, refresh } = useUsage(usageWindow);
  const plans = merged.planLimits;

  useEffect(() => {
    const timer = setInterval(refresh, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [refresh]);

  const failed = environments.filter((environment) => environment.error !== null);
  const stale = environments.filter((environment) =>
    merged.staleEnvironments.includes(environment.environmentId),
  );

  if (!isPending && environments.length === 0) {
    return (
      <SettingsCenteredHost>
        <ContentUnavailableView
          title={t("No computer connected")}
          systemImage="chart.bar"
          description={t("Connect to your computer to see usage.")}
        />
      </SettingsCenteredHost>
    );
  }

  return (
    <SettingsFormHost modifiers={[refreshable(async () => refresh())]}>
      {isPending ? (
        <Section>
          <HStack spacing={12}>
            <ProgressView />
            <Text modifiers={[foregroundStyle("secondary")]}>{t("Reading plan limits…")}</Text>
          </HStack>
        </Section>
      ) : plans.length === 0 ? (
        <Section
          title={t("Plan limits")}
          footer={<Text>{t("Connect a subscription in Settings to see plan limits.")}</Text>}
        >
          <Text modifiers={[foregroundStyle("secondary")]}>{t("No plan limits yet")}</Text>
        </Section>
      ) : (
        plans.map((limits) => <PlanSection key={limits.provider} limits={limits} />)
      )}

      {isPartial || failed.length > 0 || stale.length > 0 ? (
        <Section>
          {isPartial ? (
            <Notice systemImage="clock" text={t("Some computers are still reporting.")} />
          ) : null}
          {failed.map((environment) => (
            <Notice
              key={environment.environmentId}
              systemImage="exclamationmark.triangle"
              text={t("{name} could not report usage.", { name: environment.label })}
            />
          ))}
          {stale.map((environment) => (
            <Notice
              key={environment.environmentId}
              systemImage="arrow.down.circle"
              text={t("{name} needs an update before its usage counts here.", {
                name: environment.label,
              })}
            />
          ))}
        </Section>
      ) : null}

      {environments.map((environment) => (
        <BotUsageSection
          key={environment.environmentId}
          environment={environment}
          multipleEnvironments={environments.length > 1}
        />
      ))}
    </SettingsFormHost>
  );
}

function Notice(props: {
  readonly systemImage: "clock" | "exclamationmark.triangle" | "arrow.down.circle";
  readonly text: string;
}) {
  return (
    <HStack spacing={12}>
      <Image systemName={props.systemImage} size={15} color="secondary" />
      <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
        {props.text}
      </Text>
    </HStack>
  );
}

function PlanSection(props: { readonly limits: UsageProviderPlanLimits }) {
  const { t } = useMobileI18n();
  const { limits } = props;
  return (
    <Section title={planTitle(limits)}>
      {limits.status !== "ok" ? (
        <Text modifiers={[foregroundStyle("secondary")]}>
          {t("Couldn't read plan limits right now. Pull down to try again.")}
        </Text>
      ) : limits.windows.length === 0 ? (
        <Text modifiers={[foregroundStyle("secondary")]}>{t("No limit data yet.")}</Text>
      ) : (
        limits.windows.map((window) => (
          <PlanWindowRow key={`${window.kind}:${window.label}`} window={window} />
        ))
      )}
    </Section>
  );
}

/** A plan window as a meter that empties as it is used, warning near the end. */
function PlanWindowRow(props: { readonly window: UsagePlanWindow }) {
  const { t } = useMobileI18n();
  const remaining = remainingPercent(props.window.usedPercent);
  // Green while there is room, then orange and red as the window runs out, like a battery.
  const meterColor = remaining <= 10 ? "red" : remaining <= 25 ? "orange" : "green";
  return (
    <VStack alignment="leading" spacing={6}>
      <HStack>
        <Text>{props.window.label}</Text>
        <Spacer />
        <Text modifiers={[monospacedDigit()]}>
          {t("{percent}% left", { percent: Math.round(remaining) })}
        </Text>
      </HStack>
      <Gauge
        value={remaining}
        min={0}
        max={100}
        modifiers={[
          gaugeStyle("linearCapacity"),
          tint(meterColor),
          accessibilityLabel(props.window.label),
        ]}
      />
      <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
        {formatReset(props.window.resetsAt, t)}
      </Text>
    </VStack>
  );
}

/**
 * Per-bot usage entry points for one environment. Plan limits above describe the
 * subscription; these rows lead to what each bot spent against it.
 */
function BotUsageSection(props: {
  readonly environment: EnvironmentUsageStatus;
  readonly multipleEnvironments: boolean;
}) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const environmentId: EnvironmentId = props.environment.environmentId;
  const bots = useAtomValue(environmentBotsAtom(environmentId));
  if (bots.length === 0) return null;

  return (
    <Section
      title={
        props.multipleEnvironments
          ? t("Bots · {environment}", { environment: props.environment.label })
          : t("Bots")
      }
    >
      {bots.map((bot) => {
        const archived = bot.archivedAt !== null;
        return (
          <Button
            key={bot.id}
            onPress={() =>
              navigation.navigate("SettingsSheet", {
                screen: "SettingsContent",
                params: {
                  screen: "SettingsBotUsage",
                  params: { environmentId, botId: bot.id, botName: bot.name },
                },
              })
            }
          >
            <HStack spacing={12}>
              {/* The bot's own avatar color, so each row reads as that bot. */}
              <Image
                systemName={archived ? "archivebox.fill" : "circle.fill"}
                size={archived ? 15 : 12}
                color={archived ? "secondary" : resolveBlobRendering(bot.avatar).color}
                modifiers={[frame({ width: 24 })]}
              />
              <Text modifiers={[foregroundStyle("primary")]}>
                {archived ? t("{name} (archived)", { name: bot.name }) : bot.name}
              </Text>
              <Spacer />
              <Image systemName="chevron.right" size={13} color="secondary" />
            </HStack>
          </Button>
        );
      })}
    </Section>
  );
}
