/**
 * A group's details as a SwiftUI form inside the details sheet: rename it,
 * pick who leads, add or remove bots with checkmarks like the Clock app's
 * Repeat list, and choose which members may notify this device.
 *
 * @module features/bots/GroupDetailsScreen
 */
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@akeru/client-runtime/state/runtime";
import { BotId, type OrchestrationBot, type OrchestrationGroup } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  Button,
  HStack,
  Image,
  Picker,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
} from "@expo/ui/swift-ui";
import { IOS_SWITCH_GREEN } from "../../native/iosColors";
import {
  disabled,
  font,
  foregroundStyle,
  onSubmit,
  pickerStyle,
  submitLabel,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useEffect, useRef, useState } from "react";
import { Alert, PlatformColor, View } from "react-native";

import { GroupAvatarStack } from "../../components/GroupAvatarStack";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { NativeHeaderToolbar } from "../../native/StackHeader";
import {
  botNotificationKey,
  useMutedBotKeys,
  useSetBotNotificationsMuted,
} from "../../state/bot-notification-prefs";
import { botEnvironment, environmentBotsAtom, environmentGroupsAtom } from "../../state/bots";
import { useAtomCommand } from "../../state/use-atom-command";
import { groupChatBots } from "../threads/threadIdentity";
import { useThreadSettingsPickerPresentation } from "../threads/threadSettingsPresentation";
import {
  groupCandidateBots,
  groupMemberToggle,
  groupRenameValue,
  isGroupLeadBot,
  isGroupMemberBot,
  rebaseUneditedValue,
} from "./chatDetails.logic";
import { DetailsFormHost, DetailsHero } from "./chatDetailsForm.ios";
import { useChatDetailsTarget } from "./chatDetailsNavigation";

type CommandResult = AtomCommandResult<unknown, unknown>;

const SYSTEM_BLUE = PlatformColor("systemBlue");

export function GroupDetailsScreen() {
  const target = useChatDetailsTarget();
  const presentation = useThreadSettingsPickerPresentation();
  const groups = useAtomValue(environmentGroupsAtom(target.environmentId));
  const bots = useAtomValue(environmentBotsAtom(target.environmentId));
  const group =
    target.kind === "group" ? (groups.find((entry) => entry.id === target.groupId) ?? null) : null;

  // A group deleted on another device has no details left to show.
  useEffect(() => {
    if (group === null) presentation.onClose();
  }, [group, presentation]);

  if (group === null) return <View className="flex-1 bg-sheet-solid" />;
  return <GroupDetailsForm group={group} bots={bots} />;
}

function GroupDetailsForm(props: {
  readonly group: OrchestrationGroup;
  readonly bots: ReadonlyArray<OrchestrationBot>;
}) {
  const { group, bots } = props;
  const { t, plural } = useMobileI18n();
  const target = useChatDetailsTarget();
  const presentation = useThreadSettingsPickerPresentation();
  const accent = String(useThemeColor("--color-primary"));
  const renameGroup = useAtomCommand(botEnvironment.groups.rename, { reportFailure: false });
  const assignMember = useAtomCommand(botEnvironment.groups.assignMember, {
    reportFailure: false,
  });
  const unassignMember = useAtomCommand(botEnvironment.groups.unassignMember, {
    reportFailure: false,
  });
  const setBoss = useAtomCommand(botEnvironment.groups.setBoss, { reportFailure: false });
  const mutedBotKeys = useMutedBotKeys();
  const setBotMuted = useSetBotNotificationsMuted();
  const [name, setName] = useState(group.name);
  const nameState = useNativeState(group.name);
  const previousName = useRef(group.name);
  const [busy, setBusy] = useState(false);
  const [pendingLeadId, setPendingLeadId] = useState<string | null>(null);

  // A rename from another device replaces the field unless the user is editing it.
  useEffect(() => {
    const previous = previousName.current;
    if (previous === group.name) return;
    previousName.current = group.name;
    const next = rebaseUneditedValue(name, previous, group.name);
    if (next !== name) {
      nameState.set(next);
      setName(next);
    }
  }, [group.name, name, nameState]);

  const members = groupChatBots(group, bots);
  const candidates = groupCandidateBots(bots);
  const lead = members.find((bot) => isGroupLeadBot(group, bot.id)) ?? null;
  const renamed = groupRenameValue(group, name);

  const run = async (action: () => Promise<CommandResult>, failureTitle: string) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result._tag !== "Failure") return true;
    const error = squashAtomCommandFailure(result);
    Alert.alert(failureTitle, error instanceof Error ? error.message : undefined);
    return false;
  };

  const toggleMember = (bot: OrchestrationBot) => {
    const toggle = groupMemberToggle(group, bots, bot.id);
    switch (toggle.kind) {
      case "blocked-lead":
        Alert.alert(t("To remove {name}, make another bot the boss first.", { name: bot.name }));
        return;
      case "blocked-minimum":
        Alert.alert(
          candidates.some((candidate) => !isGroupMemberBot(group, candidate.id))
            ? t("A group needs at least two bots. Add another bot before you remove one.")
            : t(
                "A group needs at least two bots. Create a new bot in the roster before you remove one.",
              ),
        );
        return;
      case "assign":
        void run(
          () =>
            assignMember({
              environmentId: target.environmentId,
              input: { groupId: group.id, botId: bot.id, role: "specialist" },
            }),
          t("Could not add bot"),
        );
        return;
      case "unassign":
        void run(
          () =>
            unassignMember({
              environmentId: target.environmentId,
              input: { groupId: group.id, botId: bot.id },
            }),
          t("Could not remove {name}", { name: bot.name }),
        );
        return;
    }
  };

  const saveName = async () => {
    if (renamed === null || busy) return true;
    return run(
      () =>
        renameGroup({
          environmentId: target.environmentId,
          input: { groupId: group.id, name: renamed },
        }),
      t("Could not rename group"),
    );
  };

  // Done keeps a typed name instead of dropping it, then closes once it is saved.
  const done = () => {
    void saveName().then((saved) => {
      if (saved) presentation.onClose();
    });
  };

  const chooseLead = (botId: string) => {
    if (botId === "" || botId === group.bossBotId) return;
    setPendingLeadId(botId);
    void run(
      () =>
        setBoss({
          environmentId: target.environmentId,
          input: { groupId: group.id, bossBotId: BotId.make(botId), unassignPreviousBoss: false },
        }),
      t("Could not change group boss"),
    ).finally(() => setPendingLeadId(null));
  };

  return (
    <>
      <NativeHeaderToolbar placement="right">
        <NativeHeaderToolbar.Button label={t("Done")} onPress={done} />
      </NativeHeaderToolbar>
      <DetailsFormHost>
        <Section>
          <DetailsHero
            avatar={<GroupAvatarStack bots={members} seed={target.threadId} size={84} />}
            avatarSize={84}
            title={group.name}
            subtitle={plural(members.length, { one: "{count} bot", other: "{count} bots" })}
          />
        </Section>
        <Section title={t("Group name")}>
          <TextField
            text={nameState}
            onTextChange={setName}
            modifiers={[submitLabel("done"), onSubmit(() => void saveName())]}
          />
          {/* Like Contacts: Save shows up only once the name really changed. */}
          {renamed !== null ? (
            <Button
              label={busy ? t("Saving…") : t("Save name")}
              onPress={() => void saveName()}
              modifiers={[tint(SYSTEM_BLUE), disabled(busy)]}
            />
          ) : null}
        </Section>
        {members.length > 0 ? (
          <Section
            footer={
              lead ? (
                <Text>
                  {t(
                    "{boss} answers first and brings in the others when it helps. Type @ to ask one bot.",
                    { boss: lead.name },
                  )}
                </Text>
              ) : undefined
            }
          >
            <Picker
              label={t("Lead bot")}
              selection={pendingLeadId ?? group.bossBotId ?? ""}
              onSelectionChange={(botId) => chooseLead(String(botId))}
              modifiers={[pickerStyle("menu"), disabled(busy)]}
            >
              {members.map((bot) => (
                <Text key={bot.id} modifiers={[tag(bot.id)]}>
                  {bot.name}
                </Text>
              ))}
            </Picker>
          </Section>
        ) : null}
        <Section title={t("Bots")}>
          {candidates.map((bot) => {
            const member = isGroupMemberBot(group, bot.id);
            return (
              <Button key={bot.id} onPress={() => toggleMember(bot)} modifiers={[disabled(busy)]}>
                <HStack spacing={8}>
                  <Text modifiers={[foregroundStyle("primary")]}>{bot.name}</Text>
                  {isGroupLeadBot(group, bot.id) ? (
                    <Text
                      modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}
                    >
                      {t("Leads")}
                    </Text>
                  ) : null}
                  <Spacer />
                  {member ? <Image systemName="checkmark" size={15} color={accent} /> : null}
                </HStack>
              </Button>
            );
          })}
        </Section>
        {members.length > 0 ? (
          <Section
            title={t("Notifications")}
            footer={
              <Text>
                {t(
                  "This chat stays quiet only when every bot here is off. iOS notification permission must also be on.",
                )}
              </Text>
            }
          >
            {members.map((bot) => (
              <Toggle
                key={bot.id}
                label={bot.name}
                isOn={!mutedBotKeys.has(botNotificationKey(target.environmentId, bot.id))}
                onIsOnChange={(isOn) => setBotMuted(target.environmentId, bot.id, !isOn)}
                modifiers={[tint(IOS_SWITCH_GREEN)]}
              />
            ))}
          </Section>
        ) : null}
      </DetailsFormHost>
    </>
  );
}
