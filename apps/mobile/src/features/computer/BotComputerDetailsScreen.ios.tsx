/**
 * A bot's Computer page inside the bot details sheet, as a SwiftUI form:
 * whether it has a screen to watch, a row that opens the live viewer, and
 * where the bot works, which decides whether it has a screen at all.
 *
 * @module features/computer/BotComputerDetailsScreen
 */
import {
  explainComputerCapability,
  type ComputerCapabilityExplanation,
} from "@akeru/client-runtime/state/computer-viewer";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import type { BotSandbox, OrchestrationBot } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  ContentUnavailableView,
  HStack,
  Image,
  LabeledContent,
  Picker,
  Section,
  Text,
} from "@expo/ui/swift-ui";
import {
  disabled,
  fixedSize,
  foregroundStyle,
  listRowBackground,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useLayoutEffect } from "react";
import { Alert, View } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { environmentBotsAtom, botEnvironment } from "../../state/bots";
import { computerEnvironment } from "../../state/computer";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentOperateAccess } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { DetailsFormHost, DisclosureRow } from "../bots/chatDetailsForm.ios";
import { useChatDetailsTarget, type ChatDetailsStackParams } from "../bots/chatDetailsNavigation";
import {
  CLOUD_SANDBOX_NAMES,
  botWorkspaceChoice,
  botWorkspaceOptions,
  effectiveBotSandbox,
  graphicalSandboxesReady,
  type BotWorkspaceChoice,
} from "./computerDetails.logic";
import { ComputerViewerScreen } from "./ComputerViewerScreen";
import { computerProviderDriver } from "./computerViewerSession";

type DetailsNavigation = NativeStackNavigationProp<ChatDetailsStackParams>;
type MobileI18n = ReturnType<typeof useMobileI18n>;

function workspaceLabel(choice: BotSandbox, t: MobileI18n["t"]) {
  return choice === "local" ? t("Your computer") : CLOUD_SANDBOX_NAMES[choice];
}

function unavailableReason(
  capability: ComputerCapabilityExplanation,
  name: string,
  t: MobileI18n["t"],
) {
  switch (capability) {
    case "local":
      return t("{name} works directly on your computer, so there is no separate screen to watch.", {
        name,
      });
    case "sandbox":
      return t("{name} works in the cloud without a screen to watch.", { name });
    case "provider":
      return t(
        "{name}'s model can't show a screen to watch. Pick a model that supports this under Model.",
        { name },
      );
    default:
      return null;
  }
}

/** The bot's computer, pushed inside the bot details sheet. */
export function BotComputerDetailsScreen() {
  const target = useChatDetailsTarget();
  const bots = useAtomValue(environmentBotsAtom(target.environmentId));
  const bot =
    target.kind === "bot" ? (bots.find((entry) => entry.id === target.botId) ?? null) : null;
  if (bot === null) return <View className="flex-1 bg-sheet-solid" />;
  return <BotComputerForm bot={bot} />;
}

function BotComputerForm(props: { readonly bot: OrchestrationBot }) {
  const { bot } = props;
  const { t } = useMobileI18n();
  const target = useChatDetailsTarget();
  const navigation = useNavigation<DetailsNavigation>();
  const config = useAtomValue(serverEnvironment.configValueAtom(target.environmentId));
  const sandboxSettings = config?.settings.sandbox ?? null;
  const shell = useAtomValue(
    environmentThreadShells.threadShellAtom({
      environmentId: target.environmentId,
      threadId: target.threadId,
    }),
  );
  const canOperate = useEnvironmentOperateAccess(target.environmentId) === "granted";
  const updateBot = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const stateQuery = useEnvironmentQuery(
    computerEnvironment.state({
      environmentId: target.environmentId,
      input: { threadId: target.threadId },
    }),
  );
  const { refresh } = stateQuery;
  // The viewer may have stopped or resumed the computer.
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const capability = explainComputerCapability({
    sandbox: effectiveBotSandbox(bot.sandbox, sandboxSettings),
    provider: computerProviderDriver({
      engineInstanceId: bot.engine?.provider ?? null,
      threadInstanceId: shell?.modelSelection.instanceId ?? null,
      providers: config?.providers ?? [],
    }),
    state: stateQuery.data ?? null,
  });
  const hasScreen = capability === "available" || capability === "not-running";
  const running = stateQuery.data?.status === "ready" || stateQuery.data?.status === "human";
  const choice = botWorkspaceChoice(bot.sandbox);
  const options = botWorkspaceOptions(sandboxSettings, choice);
  const graphicalReady = graphicalSandboxesReady(sandboxSettings);
  const defaultSandbox = sandboxSettings?.defaultProvider ?? "local";
  const defaultWorkspaceLabel = workspaceLabel(defaultSandbox, t);
  const reason = unavailableReason(capability, bot.name, t);

  const chooseWorkspace = (next: BotWorkspaceChoice) => {
    if (next === choice) return;
    void updateBot({
      environmentId: target.environmentId,
      input: { botId: bot.id, sandbox: next === "default" ? null : next },
    }).then((result) => {
      if (result._tag !== "Failure") return;
      const error = squashAtomCommandFailure(result);
      Alert.alert(
        t("Could not save bot settings"),
        error instanceof Error ? error.message : undefined,
      );
    });
  };

  const workspaceFooter = !canOperate
    ? t("This connection can't change where {name} works.", { name: bot.name })
    : hasScreen
      ? t("{name}'s next task starts in the place you pick.", { name: bot.name })
      : graphicalReady.length > 0
        ? t("Pick a cloud computer to give {name} a screen you can watch.", {
            name: bot.name,
          })
        : t(
            "To give {name} a computer with a screen, set up a cloud computer in Settings on desktop or web.",
            { name: bot.name },
          );

  return (
    <DetailsFormHost>
      {hasScreen ? (
        <Section
          footer={
            <Text>
              {running
                ? t(
                    "You see the screen {name} works on. Pictures stream only while it is open and are not saved.",
                    { name: bot.name },
                  )
                : t("The computer starts when {name} begins a task. Send it a message first.", {
                    name: bot.name,
                  })}
            </Text>
          }
        >
          <LabeledContent label={t("Status")}>
            <HStack spacing={6}>
              <Image systemName="circle.fill" size={8} color={running ? "green" : "secondary"} />
              <Text modifiers={[foregroundStyle("secondary")]}>
                {running
                  ? t("Running")
                  : stateQuery.data?.status === "stopped"
                    ? t("Stopped")
                    : t("Not started")}
              </Text>
            </HStack>
          </LabeledContent>
          <DisclosureRow
            systemImage="play.display"
            label={t("Open computer")}
            onPress={() => navigation.navigate("BotComputerViewer")}
          />
        </Section>
      ) : (
        <Section>
          <ContentUnavailableView
            title={t("No computer to watch")}
            systemImage="desktopcomputer"
            description={reason ?? undefined}
            modifiers={[fixedSize({ vertical: true }), listRowBackground("clear")]}
          />
        </Section>
      )}
      <Section footer={<Text>{workspaceFooter}</Text>}>
        <Picker
          label={t("Where {name} works", { name: bot.name })}
          systemImage="externaldrive.connected.to.line.below"
          selection={choice}
          onSelectionChange={(value: string) => chooseWorkspace(value as BotWorkspaceChoice)}
          modifiers={[pickerStyle("menu"), disabled(!canOperate || sandboxSettings === null)]}
        >
          {options.map((option) => (
            <Text key={option} modifiers={[tag(option)]}>
              {option === "default"
                ? t("App default ({workspace})", { workspace: defaultWorkspaceLabel })
                : workspaceLabel(option, t)}
            </Text>
          ))}
        </Picker>
      </Section>
    </DetailsFormHost>
  );
}

/** The live computer, pushed from the Computer page. */
export function BotComputerViewerScreen() {
  const { t } = useMobileI18n();
  const target = useChatDetailsTarget();
  const navigation = useNavigation<DetailsNavigation>();
  const bots = useAtomValue(environmentBotsAtom(target.environmentId));
  const bot =
    target.kind === "bot" ? (bots.find((entry) => entry.id === target.botId) ?? null) : null;
  useLayoutEffect(() => {
    if (bot) navigation.setOptions({ title: t("{name}'s computer", { name: bot.name }) });
  }, [bot, navigation, t]);
  if (target.kind !== "bot") return null;
  return (
    <ComputerViewerScreen
      environmentId={target.environmentId}
      threadId={target.threadId}
      botId={target.botId}
    />
  );
}
