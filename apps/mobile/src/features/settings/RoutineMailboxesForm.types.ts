import type { MailboxPresetChoice } from "./routineMailboxes.logic";

/** One saved mailbox as Settings → Mailboxes lists it. */
export interface RoutineMailboxRow {
  readonly id: string;
  readonly name: string;
  readonly status: { readonly text: string; readonly tone: "success" | "error" | "secondary" };
  readonly busy: boolean;
  readonly onTest: () => void;
  readonly onRemove: () => void;
}

/** Plain view model for the mailbox settings form; the route screen owns data and commands. */
export interface RoutineMailboxesFormProps {
  readonly strings: {
    readonly connectedTitle: string;
    readonly emptyTitle: string;
    readonly emptyBody: string;
    readonly loading: string;
    readonly connectTitle: string;
    readonly provider: string;
    readonly host: string;
    readonly port: string;
    readonly address: string;
    readonly password: string;
    readonly name: string;
    readonly connect: string;
    readonly connecting: string;
    readonly test: string;
    readonly remove: string;
    /** The row that opens the connect form, on iOS a sheet. */
    readonly addMailbox: string;
    readonly cancel: string;
    /** Accessibility label of a mailbox's actions menu, already naming the mailbox. */
    readonly options: (name: string) => string;
    readonly help: string;
    readonly tip: string;
  };
  /** Null while the list loads. */
  readonly mailboxes: ReadonlyArray<RoutineMailboxRow> | null;
  readonly loadError: string | null;
  readonly presets: ReadonlyArray<{ readonly value: MailboxPresetChoice; readonly label: string }>;
  readonly preset: MailboxPresetChoice;
  readonly onChangePreset: (preset: MailboxPresetChoice) => void;
  readonly onChangeAddress: (value: string) => void;
  readonly onChangePassword: (value: string) => void;
  readonly onChangeName: (value: string) => void;
  readonly onChangeHost: (value: string) => void;
  readonly onChangePort: (value: string) => void;
  /** Changes after a successful connect, which empties every field, password included. */
  readonly formGeneration: number;
  readonly canConnect: boolean;
  readonly connecting: boolean;
  readonly connectError: string | null;
  readonly onConnect: () => void;
  /** Empties the draft, password included, when the connect form is dismissed unsent. */
  readonly onResetConnect: () => void;
}
