/**
 * Settings → Mailboxes: the IMAP mailboxes email routines watch. Lists each with
 * its last check, tests or removes it, and connects a new one with an app password.
 *
 * @module features/settings/SettingsMailboxesRouteScreen
 */
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  type EnvironmentId,
  ROUTINE_MAILBOX_PRESETS,
  type RoutineMailbox,
  RoutineMailboxId,
  routinePlusAddress,
} from "@akeru/contracts";
import type { StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Alert } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { routineMailboxName } from "../routines/routineTriggers";
import {
  EXAMPLE_MAILBOX_ADDRESS,
  MAILBOX_PRESET_HELP,
  type MailboxPresetChoice,
  mailboxConnectInput,
  mailboxStatusLine,
} from "./routineMailboxes.logic";
import { RoutineMailboxesForm } from "./RoutineMailboxesForm";

export type SettingsMailboxesParams = {
  readonly environmentId: EnvironmentId;
} & Record<string, unknown>;

/** The server's own reason, such as "Login failed — check the app password", when it sent one. */
function failureMessage(result: Parameters<typeof squashAtomCommandFailure>[0]) {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error && error.message.trim() ? error.message : null;
}

export function SettingsMailboxesRouteScreen({
  route,
}: StaticScreenProps<SettingsMailboxesParams>) {
  const { t } = useMobileI18n();
  const { environmentId } = route.params;
  const query = useEnvironmentQuery(
    serverEnvironment.routineMailboxes({ environmentId, input: {} }),
  );
  const connect = useAtomCommand(serverEnvironment.connectRoutineMailbox, {
    reportFailure: false,
  });
  const test = useAtomCommand(serverEnvironment.testRoutineMailbox, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.removeRoutineMailbox, { reportFailure: false });
  const [preset, setPreset] = useState<MailboxPresetChoice>("gmail");
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("993");
  const [formGeneration, setFormGeneration] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{
    readonly mailboxId: string;
    readonly action: "test" | "remove";
  } | null>(null);
  const input = mailboxConnectInput({ preset, address, password, label: name, host, port });

  const resetDraft = () => {
    setAddress("");
    setPassword("");
    setName("");
    setHost("");
    setPort("993");
    setConnectError(null);
    setFormGeneration((current) => current + 1);
  };

  const submit = async () => {
    if (!input || connecting) return;
    setConnecting(true);
    setConnectError(null);
    const result = await connect({ environmentId, input });
    setConnecting(false);
    if (result._tag === "Failure") {
      setConnectError(failureMessage(result) ?? t("Could not connect the mailbox."));
      return;
    }
    if (result._tag !== "Success") return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // The password never stays on the phone once the server has it.
    resetDraft();
    query.refresh();
  };

  const runCheck = async (mailbox: RoutineMailbox) => {
    if (busy) return;
    setBusy({ mailboxId: mailbox.id, action: "test" });
    const result = await test({
      environmentId,
      input: { mailboxId: RoutineMailboxId.make(mailbox.id) },
    });
    setBusy(null);
    if (result._tag === "Failure") {
      Alert.alert(t("Could not check mailbox"), failureMessage(result) ?? undefined);
    }
    query.refresh();
  };

  const confirmRemove = (mailbox: RoutineMailbox) =>
    Alert.alert(
      t("Remove mailbox “{name}”?", { name: mailbox.label }),
      t("Email routines that use it stop running until you choose another mailbox."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Remove"),
          style: "destructive",
          onPress: () => {
            void (async () => {
              setBusy({ mailboxId: mailbox.id, action: "remove" });
              const result = await remove({
                environmentId,
                input: { mailboxId: RoutineMailboxId.make(mailbox.id) },
              });
              setBusy(null);
              if (result._tag === "Failure") {
                Alert.alert(t("Could not remove mailbox"), failureMessage(result) ?? undefined);
              }
              query.refresh();
            })();
          },
        },
      ],
    );

  const tipAddress = routinePlusAddress(
    address.trim().includes("@") ? address.trim() : EXAMPLE_MAILBOX_ADDRESS,
  );

  return (
    <RoutineMailboxesForm
      strings={{
        connectedTitle: t("Connected mailboxes"),
        emptyTitle: t("No mailboxes yet"),
        emptyBody: t("Connect a mailbox so email routines can watch it for new mail."),
        loading: t("Loading…"),
        connectTitle: t("Connect a mailbox"),
        provider: t("Provider"),
        host: t("IMAP server"),
        port: t("Port"),
        address: t("Email address"),
        password: t("App password"),
        name: t("Name (optional)"),
        connect: t("Connect"),
        connecting: t("Connecting…"),
        test: t("Check now"),
        remove: t("Remove"),
        addMailbox: t("Add Mailbox"),
        cancel: t("Cancel"),
        options: (mailboxName) => t("Options for {name}", { name: mailboxName }),
        help: t(MAILBOX_PRESET_HELP[preset]),
        tip: t("Tip: send mail for a routine to {address} and filter on it in the routine.", {
          address: tipAddress,
        }),
      }}
      mailboxes={
        query.data
          ? query.data.mailboxes.map((mailbox) => ({
              id: mailbox.id,
              name: routineMailboxName(mailbox),
              status:
                busy?.mailboxId === mailbox.id && busy.action === "test"
                  ? { text: t("Checking…"), tone: "secondary" as const }
                  : mailboxStatusLine(mailbox, t),
              busy: busy !== null,
              onTest: () => void runCheck(mailbox),
              onRemove: () => confirmRemove(mailbox),
            }))
          : null
      }
      loadError={query.error ? t("Could not load mailboxes.") : null}
      presets={[
        ...ROUTINE_MAILBOX_PRESETS.map((entry) => ({ value: entry.id, label: entry.label })),
        { value: "other" as const, label: t("Other") },
      ]}
      preset={preset}
      onChangePreset={(next) => {
        setPreset(next);
        setConnectError(null);
      }}
      onChangeAddress={setAddress}
      onChangePassword={setPassword}
      onChangeName={setName}
      onChangeHost={setHost}
      onChangePort={setPort}
      formGeneration={formGeneration}
      canConnect={input !== null}
      connecting={connecting}
      connectError={connectError}
      onConnect={() => void submit()}
      onResetConnect={resetDraft}
    />
  );
}
