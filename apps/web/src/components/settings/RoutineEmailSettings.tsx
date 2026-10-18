import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@akeru/client-runtime/state/runtime";
import {
  ROUTINE_MAILBOX_PRESETS,
  routinePlusAddress,
  type EnvironmentId,
  type RoutineMailbox,
  type RoutineMailboxConnectInput,
} from "@akeru/contracts";
import type { MessageKey } from "@akeru/client-runtime/i18n";
import { LoaderIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useI18n } from "../../i18n";
import { useSettingsEnvironmentId } from "../../settingsDialogStore";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

export type RoutineMailboxPresetChoice = (typeof ROUTINE_MAILBOX_PRESETS)[number]["id"] | "other";

const PRESET_CHOICES: readonly RoutineMailboxPresetChoice[] = [
  ...ROUTINE_MAILBOX_PRESETS.map((preset) => preset.id),
  "other",
];

/** How to get an app password from each provider; IMAP logins refuse the account password. */
const PRESET_HELP: Readonly<Record<RoutineMailboxPresetChoice, MessageKey>> = {
  gmail: "Turn on 2-Step Verification, then create an app password in your Google Account.",
  icloud: "Create an app-specific password at account.apple.com.",
  outlook: "Create an app password in your Microsoft account security settings.",
  other:
    "Enter your provider's IMAP server. Most providers need an app password, not your account password.",
};

const DEFAULT_IMAP_PORT = 993;

export interface RoutineMailboxForm {
  readonly preset: RoutineMailboxPresetChoice;
  readonly host: string;
  readonly port: string;
  readonly address: string;
  readonly password: string;
  readonly label: string;
}

const EMPTY_FORM: RoutineMailboxForm = {
  preset: "gmail",
  host: "",
  port: String(DEFAULT_IMAP_PORT),
  address: "",
  password: "",
  label: "",
};

/**
 * The connect request a filled-in form makes, or null while it is incomplete. The
 * username is the address, which is how the presets' providers log in.
 */
export function routineMailboxConnectInput(
  form: RoutineMailboxForm,
): RoutineMailboxConnectInput | null {
  const preset = ROUTINE_MAILBOX_PRESETS.find((candidate) => candidate.id === form.preset);
  const host = preset ? preset.host : form.host.trim();
  const port = preset ? preset.port : Number(form.port.trim() || DEFAULT_IMAP_PORT);
  const address = form.address.trim();
  const label = form.label.trim();
  if (!host || !address || form.password.length === 0) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return {
    host,
    port,
    username: address,
    password: form.password,
    address,
    ...(label ? { label } : {}),
  };
}

function presetLabel(choice: RoutineMailboxPresetChoice, t: (key: MessageKey) => string) {
  return (
    ROUTINE_MAILBOX_PRESETS.find((preset) => preset.id === choice)?.label ?? t("Other provider")
  );
}

/** Watched mailboxes for email routines, on the Channels settings page. */
export function RoutineEmailSettingsSection() {
  const environmentId = useSettingsEnvironmentId();
  if (environmentId === null) return null;
  return <RoutineEmailSettingsContent key={environmentId} environmentId={environmentId} />;
}

function RoutineEmailSettingsContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useI18n();
  const query = useEnvironmentQuery(
    serverEnvironment.routineMailboxes({ environmentId, input: {} }),
  );
  const connect = useAtomCommand(serverEnvironment.connectRoutineMailbox, {
    reportFailure: false,
  });
  const test = useAtomCommand(serverEnvironment.testRoutineMailbox, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.removeRoutineMailbox, { reportFailure: false });
  const [form, setForm] = useState<RoutineMailboxForm>(EMPTY_FORM);
  // "connect", or the action and id of the mailbox row that is busy.
  const [pending, setPending] = useState<string | null>(null);
  const mailboxes = query.data?.mailboxes ?? [];
  const input = routineMailboxConnectInput(form);
  const tipAddress = routinePlusAddress(
    form.address.trim() || mailboxes[0]?.address || "you@gmail.com",
  );

  const reportFailure = (title: string, result: AtomCommandResult<unknown, unknown>): boolean => {
    if (result._tag !== "Failure") return false;
    if (isAtomCommandInterrupted(result)) return true;
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title,
      description: error instanceof Error ? error.message : t("Something went wrong. Try again."),
    });
    return true;
  };

  const connectMailbox = async () => {
    if (!input || pending !== null) return;
    setPending("connect");
    const result = await connect({ environmentId, input });
    setPending(null);
    if (reportFailure(t("Could not connect the mailbox"), result)) return;
    // The password is write-only; nothing keeps it once the server has it.
    setForm({ ...EMPTY_FORM, preset: form.preset });
    toastManager.add({ type: "success", title: t("Mailbox connected") });
    query.refresh();
  };

  const testMailbox = async (mailbox: RoutineMailbox) => {
    setPending(`test:${mailbox.id}`);
    const result = await test({ environmentId, input: { mailboxId: mailbox.id } });
    setPending(null);
    reportFailure(t("Could not test {name}", { name: mailbox.label }), result);
    query.refresh();
  };

  const removeMailbox = async (mailbox: RoutineMailbox) => {
    // The confirm host is mounted at the app root; without it, removing fails closed.
    const confirmed =
      (await requestConfirmDialog(
        t(
          "Remove {name}? Email routines that read it stop starting until you choose another mailbox.",
          { name: mailbox.label },
        ),
        { variant: "destructive" },
      )) ?? false;
    if (!confirmed) return;
    setPending(`remove:${mailbox.id}`);
    const result = await remove({ environmentId, input: { mailboxId: mailbox.id } });
    setPending(null);
    if (!reportFailure(t("Could not remove {name}", { name: mailbox.label }), result)) {
      query.refresh();
    }
  };

  return (
    <SettingsSection {...searchableSetting("routine-email", t)}>
      <SettingsRow
        title={t("Mailboxes for routines")}
        description={
          <>
            <p>
              {t(
                "Email routines start when a matching message arrives in a mailbox you connect here. The app password stays on this server.",
              )}
            </p>
            <p className="mt-1">
              {t("Tip: send mail for a routine to {address} and filter on it in the routine.", {
                address: tipAddress,
              })}
            </p>
          </>
        }
        status={
          query.error ? (
            <span className="text-destructive">
              {t("Could not load mailboxes: {error}", { error: query.error })}
            </span>
          ) : query.data && mailboxes.length === 0 ? (
            t("No mailboxes connected yet.")
          ) : null
        }
        control={
          query.error ? (
            <Button size="xs" variant="outline" disabled={query.isPending} onClick={query.refresh}>
              {t("Retry")}
            </Button>
          ) : null
        }
      />
      {mailboxes.map((mailbox) => (
        <RoutineMailboxRow
          key={mailbox.id}
          mailbox={mailbox}
          busyAction={
            pending === `test:${mailbox.id}`
              ? "test"
              : pending === `remove:${mailbox.id}`
                ? "remove"
                : null
          }
          disabled={pending !== null}
          onTest={() => void testMailbox(mailbox)}
          onRemove={() => void removeMailbox(mailbox)}
        />
      ))}
      <SettingsRow title={t("Connect a mailbox")} description={t(PRESET_HELP[form.preset])}>
        <form
          className="grid gap-3 pt-3 pb-2 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void connectMailbox();
          }}
        >
          <label className="space-y-1.5 text-sm">
            <span>{t("Mail provider")}</span>
            <Select
              value={form.preset}
              onValueChange={(value) => {
                if (!value) return;
                setForm({ ...form, preset: value as RoutineMailboxPresetChoice });
              }}
            >
              <SelectTrigger aria-label={t("Mail provider")} className="w-full">
                <SelectValue>{presetLabel(form.preset, t)}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {PRESET_CHOICES.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {presetLabel(choice, t)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </label>
          <label className="space-y-1.5 text-sm">
            <span>{t("Label (optional)")}</span>
            <Input
              value={form.label}
              placeholder={t("Work")}
              onChange={(event) => setForm({ ...form, label: event.target.value })}
            />
          </label>
          {form.preset === "other" ? (
            <>
              <label className="space-y-1.5 text-sm">
                <span>{t("IMAP server")}</span>
                <Input
                  value={form.host}
                  placeholder="imap.example.com"
                  autoComplete="off"
                  onChange={(event) => setForm({ ...form, host: event.target.value })}
                />
              </label>
              <label className="space-y-1.5 text-sm">
                <span>{t("Port")}</span>
                <Input
                  value={form.port}
                  inputMode="numeric"
                  onChange={(event) => setForm({ ...form, port: event.target.value })}
                />
              </label>
            </>
          ) : null}
          <label className="space-y-1.5 text-sm">
            <span>{t("Email address")}</span>
            <Input
              type="email"
              value={form.address}
              placeholder="you@gmail.com"
              autoComplete="off"
              onChange={(event) => setForm({ ...form, address: event.target.value })}
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span>{t("App password")}</span>
            <Input
              type="password"
              value={form.password}
              autoComplete="new-password"
              onChange={(event) => setForm({ ...form, password: event.target.value })}
            />
          </label>
          <div className="sm:col-span-2">
            <Button size="sm" type="submit" disabled={!input || pending !== null}>
              {pending === "connect" ? <LoaderIcon className="size-3 animate-spin" /> : null}
              {pending === "connect" ? t("Connecting…") : t("Connect")}
            </Button>
          </div>
        </form>
      </SettingsRow>
    </SettingsSection>
  );
}

const STATUS_BADGES = {
  ok: { label: "Connected", variant: "success" },
  error: { label: "Error", variant: "error" },
  pending: { label: "Not checked yet", variant: "secondary" },
} as const satisfies Record<
  RoutineMailbox["status"],
  { readonly label: MessageKey; readonly variant: "success" | "error" | "secondary" }
>;

/** One connected mailbox: its address, how its last check went, and Test and Remove. */
export function RoutineMailboxRow({
  mailbox,
  busyAction,
  disabled,
  onTest,
  onRemove,
}: {
  readonly mailbox: RoutineMailbox;
  readonly busyAction: "test" | "remove" | null;
  readonly disabled: boolean;
  readonly onTest: () => void;
  readonly onRemove: () => void;
}) {
  const { t } = useI18n();
  const badge = STATUS_BADGES[mailbox.status];
  return (
    <SettingsRow
      data-routine-mailbox={mailbox.id}
      title={
        <span className="flex items-center gap-2">
          {mailbox.label}
          <Badge variant={badge.variant} className="h-4 px-1.5 text-[10px]">
            {t(badge.label)}
          </Badge>
        </span>
      }
      description={
        mailbox.label === mailbox.address ? mailbox.host : `${mailbox.address} · ${mailbox.host}`
      }
      status={
        mailbox.status === "error" && mailbox.statusMessage ? (
          <span className="text-destructive">{mailbox.statusMessage}</span>
        ) : null
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={onTest}
            aria-label={t("Test {name}", { name: mailbox.label })}
          >
            {busyAction === "test" ? <LoaderIcon className="size-3 animate-spin" /> : null}
            {t("Test")}
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={disabled}
            onClick={onRemove}
            aria-label={t("Remove {name}", { name: mailbox.label })}
          >
            {t("Remove")}
          </Button>
        </div>
      }
    />
  );
}
