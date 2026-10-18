import type { RoutineEmailMatch } from "@akeru/contracts";
import type { SFSymbol } from "expo-symbols";

import type { RoutineScheduleKind } from "./routineTriggers";

/** Plain view models for the native routine forms; screens own the data and commands. */
export interface RoutineListRow {
  readonly id: string;
  readonly name: string;
  readonly schedule: string;
  readonly note: string;
  /** Null while the routine is a draft that still needs review. */
  readonly active: boolean | null;
  readonly toggleDisabled: boolean;
  readonly onToggle: (next: boolean) => void;
  readonly onOpen: () => void;
}

/** A follow-up the bot scheduled; swiping it cancels it. */
export interface CheckInFollowUpRow {
  readonly id: string;
  readonly title: string;
  /** When it runs and the chat it reports to. */
  readonly detail: string;
  readonly note: string;
  readonly canceling: boolean;
  readonly onCancel: () => void;
}

/** One past follow-up or check-in run. */
export interface CheckInRecentRow {
  readonly id: string;
  readonly outcome: string;
  readonly tone: "success" | "error" | "info" | "secondary";
  readonly time: string;
  /** What it was about, and the bot's note or why it failed. */
  readonly summary: string;
  /** Opens the chat the run messaged; null when it stayed quiet. */
  readonly onOpenChat: (() => void) | null;
}

/** The bot's follow-ups and check-ins, as a section of plain rows. */
export interface CheckInsSectionModel {
  readonly title: string;
  /** "Next check-in: Today at 1:00 PM", or what the level means. */
  readonly status: string;
  readonly followUps: ReadonlyArray<CheckInFollowUpRow>;
  /** Shown instead of rows while nothing is scheduled; null hides it. */
  readonly emptyFollowUps: string | null;
  readonly cancelLabel: string;
  readonly openChatLabel: string;
  /** Footer under the follow-ups, such as how to cancel one. */
  readonly footer: string | null;
  /** Opens the full Check-ins screen from the routines list. */
  readonly showAll: { readonly label: string; readonly onPress: () => void } | null;
}

export interface CheckInsFormProps {
  readonly checkIns: CheckInsSectionModel;
  readonly recentTitle: string;
  readonly emptyRecent: string;
  readonly recent: ReadonlyArray<CheckInRecentRow>;
}

export interface RoutineListFormProps {
  /** The bot's follow-ups and check-ins, above its routines. */
  readonly checkIns?: CheckInsSectionModel | null;
  readonly newRoutine: {
    readonly title: string;
    readonly subtitle: string;
    readonly onPress: () => void;
  } | null;
  readonly sectionTitle: string;
  readonly rows: ReadonlyArray<RoutineListRow>;
  readonly empty: { readonly title: string; readonly body: string } | null;
}

export interface RoutineDetailAction {
  readonly label: string;
  readonly systemImage: SFSymbol;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
}

export interface RoutineDetailFormProps {
  readonly active: {
    readonly label: string;
    readonly value: boolean;
    readonly disabled: boolean;
    readonly onChange: (next: boolean) => void;
    readonly footer: string | null;
  } | null;
  readonly review: {
    readonly title: string;
    readonly body: string;
    readonly approveLabel: string;
    readonly disabled: boolean;
    readonly onApprove: () => void;
  } | null;
  readonly whenTitle: string;
  readonly whenRows: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  /** What starts a webhook or email routine, null for clock schedules. */
  readonly trigger: RoutineTriggerSection | null;
  readonly instructionTitle: string;
  readonly instruction: string;
  readonly runsTitle: string;
  readonly emptyRuns: string;
  readonly runs: ReadonlyArray<{
    readonly id: string;
    readonly status: string;
    readonly tone: "success" | "error" | "warning" | "info" | "secondary";
    readonly time: string;
    readonly summary: string;
    /** "Triggered by email from …" for webhook and email runs. */
    readonly trigger: string | null;
  }>;
  readonly actions: ReadonlyArray<RoutineDetailAction>;
  readonly deleteAction: RoutineDetailAction & { readonly footer: string };
}

/** The webhook URL or the watched mailbox and rules of a trigger routine. */
export interface RoutineTriggerSection {
  readonly title: string;
  readonly rows: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  /** A webhook URL to show in full with a copy button; `value` is null while it loads. */
  readonly link: {
    readonly value: string | null;
    readonly placeholder: string;
    readonly copyLabel: string;
    readonly onCopy: () => void;
  } | null;
  readonly footer: string | null;
}

/** The mailbox and match rules an email routine is edited with. */
export interface RoutineEmailFields {
  readonly title: string;
  readonly footer: string;
  readonly mailboxLabel: string;
  readonly mailboxId: string;
  readonly mailboxes: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly onChangeMailbox: (mailboxId: string) => void;
  /** Shown instead of the mailbox picker while the environment has no mailboxes. */
  readonly emptyNote: string | null;
  readonly rules: ReadonlyArray<{
    readonly key: keyof RoutineEmailMatch;
    readonly label: string;
    readonly value: string;
    readonly placeholder: string;
    readonly onChange: (value: string) => void;
  }>;
  /** Fills the To rule with the mailbox's plus address while it is empty. */
  readonly suggestion: { readonly label: string; readonly onPress: () => void } | null;
}

export interface RoutineEditFormProps {
  readonly labels: {
    readonly name: string;
    readonly namePlaceholder: string;
    readonly instruction: string;
    readonly instructionFooter: string;
    readonly whenToRun: string;
    /** Labels the kind picker: a clock schedule, a webhook, or an email. */
    readonly runs: string;
    readonly every: string;
    readonly time: string;
    readonly startingAt: string;
    readonly timezone: string;
    readonly days: string;
    readonly date: string;
    readonly onlyBetween: string;
    readonly until: string;
    /** Shown under the schedule while a one-time date and time is in the past. */
    readonly pastDate: string;
  };
  readonly job: string;
  readonly onChangeJob: (value: string) => void;
  readonly procedure: string;
  readonly onChangeProcedure: (value: string) => void;
  readonly kind: RoutineScheduleKind;
  readonly kindOptions: ReadonlyArray<{
    readonly value: RoutineEditFormProps["kind"];
    readonly label: string;
  }>;
  readonly onChangeKind: (kind: RoutineEditFormProps["kind"]) => void;
  readonly weekdays: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly selected: boolean;
  }>;
  readonly onToggleDay: (value: string) => void;
  readonly everyMinutes: number | null;
  readonly intervalOptions: ReadonlyArray<{ readonly value: number; readonly label: string }>;
  readonly onChangeEvery: (minutes: number) => void;
  /** The clock time, or null for a webhook or email trigger, which hides every clock field. */
  readonly time: string | null;
  readonly onChangeTime: (time: string) => void;
  /** The `YYYY-MM-DD` of a one-time schedule, null otherwise. */
  readonly date: string | null;
  readonly onChangeDate: (date: string) => void;
  readonly onceInPast: boolean;
  /** The last `HH:MM` an interval runs each day, or null for all day. */
  readonly until: string | null;
  readonly onChangeUntil: (until: string | null) => void;
  readonly timezone: string;
  /** The email trigger's fields, null for every other kind. */
  readonly email: RoutineEmailFields | null;
}

/** A whole-screen loading state or message, such as a deleted routine. */
export interface RoutineMessageViewProps {
  readonly title: string;
  readonly description?: string;
  readonly systemImage?: SFSymbol;
  /** Shows a spinner with the title instead of a message. */
  readonly loading?: boolean;
}
