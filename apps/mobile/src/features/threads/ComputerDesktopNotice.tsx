import { useAtomValue } from "@effect/atom-react";
import type { BotId, EnvironmentId, ThreadId } from "@akeru/contracts";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { environmentBotsAtom } from "../../state/bots";
import { computerEnvironment } from "../../state/computer";
import { useEnvironmentQuery } from "../../state/query";
import { ComputerViewerModal } from "../computer/ComputerViewerModal";

/**
 * Shows that a bot's computer is running and opens it. The viewer stays open
 * while the computer stops or ends under it, so it can say why.
 */
export function ComputerDesktopNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly botId: BotId | null;
  /** Changes when the chat's latest turn starts or settles, which is when a computer starts or stops. */
  readonly turnActivity: string;
}) {
  const { t } = useMobileI18n();
  const iconColor = useThemeColor("--color-icon-subtle");
  const accent = useThemeColor("--color-primary-foreground");
  const bots = useAtomValue(environmentBotsAtom(props.environmentId));
  const bot = props.botId === null ? null : bots.find((entry) => entry.id === props.botId);
  const [open, setOpen] = useState(false);
  const query = useEnvironmentQuery(
    bot
      ? computerEnvironment.state({
          environmentId: props.environmentId,
          input: { threadId: props.threadId },
        })
      : null,
  );
  const state = query.data;
  const { refresh } = query;
  const seenActivity = useRef(props.turnActivity);
  useEffect(() => {
    if (seenActivity.current === props.turnActivity) return;
    seenActivity.current = props.turnActivity;
    refresh();
  }, [props.turnActivity, refresh]);
  // Another chat in the same screen must not inherit an open viewer.
  useEffect(() => setOpen(false), [props.environmentId, props.threadId]);

  if (!bot) return null;
  const running = state?.status === "ready" || state?.status === "human";
  const closeViewer = () => {
    setOpen(false);
    // The viewer may have stopped or resumed the computer.
    refresh();
  };

  return (
    <>
      {running ? (
        <View className="mx-4 mb-2 flex-row items-center gap-3 rounded-xl border border-border-subtle bg-card px-3 py-2">
          <SymbolView name="desktopcomputer" size={16} tintColor={iconColor} type="monochrome" />
          <View className="flex-1">
            <Text className="text-sm font-t3-medium text-foreground">
              {t("{name}'s computer is running", { name: bot.name })}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {t("Watch it, or take over for a password, code, or check.")}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Open {name}'s computer", { name: bot.name })}
            onPress={() => setOpen(true)}
            className="min-h-9 flex-row items-center gap-1.5 rounded-full bg-primary px-3"
          >
            <SymbolView name="play.fill" size={11} tintColor={accent} type="monochrome" />
            <Text className="text-sm font-t3-bold text-primary-foreground">
              {t("Open computer")}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <ComputerViewerModal
        target={
          open
            ? {
                environmentId: props.environmentId,
                threadId: props.threadId,
                botId: bot.id,
                botName: bot.name,
              }
            : null
        }
        onClose={closeViewer}
      />
    </>
  );
}
