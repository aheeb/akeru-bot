/**
 * The connect form behind Settings → Mailboxes: provider presets, the input it
 * sends, and how a saved mailbox's status reads.
 *
 * @module features/settings/routineMailboxes.logic
 */
import type { MessageKey } from "@akeru/client-runtime/i18n";
import {
  ROUTINE_MAILBOX_PRESETS,
  type RoutineMailbox,
  type RoutineMailboxConnectInput,
  type RoutineMailboxPreset,
} from "@akeru/contracts";

/** A known mail provider, or "other" for a hand-entered IMAP server. */
export type MailboxPresetChoice = RoutineMailboxPreset["id"] | "other";

export interface MailboxConnectForm {
  readonly preset: MailboxPresetChoice;
  readonly address: string;
  readonly password: string;
  readonly label: string;
  /** Used only by "other"; presets bring their own server. */
  readonly host: string;
  readonly port: string;
}

/** How to get the app password each provider asks for. */
export const MAILBOX_PRESET_HELP = {
  gmail: "Turn on 2-Step Verification, then create an app password in your Google Account.",
  icloud: "Create an app-specific password at account.apple.com.",
  outlook: "Create an app password in your Microsoft account security settings.",
  other: "Use the IMAP server, port, and app password from your mail provider.",
} as const satisfies Record<MailboxPresetChoice, MessageKey>;

/** The address the plus-address tip shows when none is typed yet. */
export const EXAMPLE_MAILBOX_ADDRESS = "you@gmail.com";

/**
 * What Connect sends, or null while a required field is missing. The address is
 * also the IMAP username, which is what Gmail, iCloud, and Outlook expect.
 */
export function mailboxConnectInput(form: MailboxConnectForm): RoutineMailboxConnectInput | null {
  const address = form.address.trim();
  const label = form.label.trim();
  if (!address || form.password.length === 0) return null;
  const server = mailboxServer(form);
  if (!server) return null;
  return {
    host: server.host,
    port: server.port,
    username: address,
    password: form.password,
    address,
    ...(label ? { label } : {}),
  };
}

function mailboxServer(
  form: Pick<MailboxConnectForm, "preset" | "host" | "port">,
): { readonly host: string; readonly port: number } | null {
  if (form.preset !== "other") {
    const preset = ROUTINE_MAILBOX_PRESETS.find((entry) => entry.id === form.preset);
    return preset ? { host: preset.host, port: preset.port } : null;
  }
  const host = form.host.trim();
  const port = Number(form.port.trim() || "993");
  if (!host || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host, port };
}

/** How a saved mailbox's last check reads, with the server's reason on failure. */
export function mailboxStatusLine(
  mailbox: Pick<RoutineMailbox, "status" | "statusMessage">,
  t: (key: MessageKey) => string,
): { readonly text: string; readonly tone: "success" | "error" | "secondary" } {
  if (mailbox.status === "ok") return { text: t("Connected"), tone: "success" };
  if (mailbox.status === "error") {
    return { text: mailbox.statusMessage?.trim() || t("Check failed"), tone: "error" };
  }
  return { text: t("Not checked yet"), tone: "secondary" };
}
