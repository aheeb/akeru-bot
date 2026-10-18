/**
 * Per-bot usage on iPhone, as a SwiftUI form with the same states and honesty
 * rules as the fallback screen: tokens by kind, the cap as a meter with where
 * it is changed, the estimated cost, and the subscription pool.
 *
 * The query does not poll. It reads on arrival, when the app returns to the
 * foreground, when this screen is focused again, and on pull to refresh.
 *
 * @module features/usage/BotUsageRouteScreen
 */
import { BotId, type AkeruBotUsageSnapshot } from "@akeru/contracts";
import {
  Button,
  ContentUnavailableView,
  Gauge,
  LabeledContent,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  buttonStyle,
  fixedSize,
  foregroundStyle,
  gaugeStyle,
  monospacedDigit,
  refreshable,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { StaticScreenProps } from "@react-navigation/native";
import { useMemo } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { botUsageEnvironment } from "../../state/botUsage";
import { useEnvironmentQuery } from "../../state/query";
import {
  SettingsCenteredHost,
  SettingsFormHost,
} from "../settings/components/SettingsFormHost.ios";
import type { BotUsageParams } from "./BotUsageRouteScreen";
import { botUsageView, type BotUsageRow } from "./botUsagePresentation";
import { useRefreshOnRefocus } from "./useRefreshOnRefocus";

export type { BotUsageParams } from "./BotUsageRouteScreen";

const TOKEN_ROWS = new Set(["input", "output", "memory", "reserved"]);

/** Server wording like "Unavailable" or "No cap" is translated; counts pass through. */
function isWording(value: string): boolean {
  return /^[A-Za-z ]+$/.test(value);
}

export function BotUsageRouteScreen({ route }: StaticScreenProps<BotUsageParams>) {
  const { t } = useMobileI18n();
  const { environmentId, botId, botName } = route.params;
  const usageAtom = useMemo(
    () => botUsageEnvironment.summary({ environmentId, input: { botId: BotId.make(botId) } }),
    [botId, environmentId],
  );
  const query = useEnvironmentQuery(usageAtom);
  useRefreshOnRefocus(`${environmentId}:${botId}`, query.refresh);
  const view = botUsageView(query);
  const snapshot = view.kind === "ready" ? query.data : null;

  return (
    <>
      <NativeStackScreenOptions options={{ title: botName }} />
      {view.kind === "loading" ? (
        <SettingsCenteredHost>
          <VStack spacing={12}>
            <ProgressView />
            <Text modifiers={[foregroundStyle("secondary")]}>{t("Loading…")}</Text>
          </VStack>
        </SettingsCenteredHost>
      ) : view.kind === "error" || view.kind === "empty" ? (
        <SettingsCenteredHost>
          <VStack spacing={12}>
            <Spacer />
            <ContentUnavailableView
              title={view.kind === "error" ? t("Usage unavailable") : t("No usage")}
              systemImage={view.kind === "error" ? "exclamationmark.triangle" : "chart.bar"}
              description={
                view.kind === "error"
                  ? t("Check the connection and try again.")
                  : t("This bot has not recorded any usage yet.")
              }
              modifiers={[fixedSize({ vertical: true })]}
            />
            {view.kind === "error" ? (
              <Button
                label={t("Try again")}
                onPress={query.refresh}
                modifiers={[buttonStyle(NATIVE_LIQUID_GLASS_SUPPORTED ? "glass" : "bordered")]}
              />
            ) : null}
            <Spacer />
          </VStack>
        </SettingsCenteredHost>
      ) : (
        <SettingsFormHost modifiers={[refreshable(async () => query.refresh())]}>
          <>
            <Section
              title={t("Tokens")}
              footer={
                <Text>
                  {[
                    t("Memory is what {name} uses in the background to remember things.", {
                      name: botName,
                    }),
                    view.partialNotice ? t(view.partialNotice) : null,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </Text>
              }
            >
              {view.rows
                .filter((row) => TOKEN_ROWS.has(row.key))
                .map((row) => (
                  <UsageValueRow key={row.key} row={row} />
                ))}
            </Section>
            {view.rows
              .filter((row) => !TOKEN_ROWS.has(row.key))
              .map((row) => (
                <Section
                  key={row.key}
                  footer={row.caption === undefined ? undefined : <Text>{t(row.caption)}</Text>}
                >
                  <UsageValueRow row={row} />
                  {snapshot ? <UsageMeter rowKey={row.key} snapshot={snapshot} /> : null}
                </Section>
              ))}
          </>
        </SettingsFormHost>
      )}
    </>
  );
}

function UsageValueRow(props: { readonly row: BotUsageRow }) {
  const { t } = useMobileI18n();
  const { row } = props;
  return (
    <LabeledContent label={t(row.label)}>
      <Text
        modifiers={[foregroundStyle(row.unavailable ? "tertiary" : "secondary"), monospacedDigit()]}
      >
        {isWording(row.value) ? t(row.value) : row.value}
      </Text>
    </LabeledContent>
  );
}

/** How full the cap or the subscription pool is, when the server counted both ends. */
function UsageMeter(props: { readonly rowKey: string; readonly snapshot: AkeruBotUsageSnapshot }) {
  const fraction = meterFraction(props.rowKey, props.snapshot);
  if (fraction === null) return null;
  // Green while there is room, then orange and red near the cap, like a battery.
  const color = fraction >= 0.9 ? "red" : fraction >= 0.75 ? "orange" : "green";
  return <Gauge value={fraction} modifiers={[gaugeStyle("linearCapacity"), tint(color)]} />;
}

function meterFraction(rowKey: string, snapshot: AkeruBotUsageSnapshot): number | null {
  if (rowKey === "cap" && snapshot.usageCap !== null && snapshot.usageCap.limit > 0) {
    return Math.min(1, snapshot.consumedTokens / snapshot.usageCap.limit);
  }
  const pool = snapshot.subscriptionPool;
  if (rowKey === "subscription-pool" && pool.status === "available") {
    if (pool.unit === "percent") return Math.min(1, pool.used / 100);
    return pool.limit > 0 ? Math.min(1, pool.used / pool.limit) : null;
  }
  return null;
}
