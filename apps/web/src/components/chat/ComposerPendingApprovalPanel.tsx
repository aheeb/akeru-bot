import { routineApprovalSummary, routineIntervalLabel } from "@akeru/client-runtime/routines";
import { approvalDetails, approvalHeadline } from "@akeru/client-runtime/approval-presentation";
import { ChevronDownIcon, ClockIcon } from "lucide-react";
import { memo } from "react";
import { createTranslator } from "@akeru/client-runtime/i18n";
import { AKERU_CREATE_ROUTINE_TOOL_NAME, AKERU_PRODUCT_FEEDBACK_TOOL_NAME } from "@akeru/contracts";
import { type PendingApproval } from "../../session-logic";
import { describeCommandApproval } from "~/lib/commandApprovalDetails";
import { useI18n } from "~/i18n";
import { cn } from "~/lib/utils";

type Translate = ReturnType<typeof useI18n>["t"];

const englishTranslator = createTranslator("en");

interface ComposerPendingApprovalPanelProps {
  approval: PendingApproval;
  /** The bot asking, so the heading reads "Ada wants to send a message". */
  botName?: string | null;
  pendingCount: number;
  className?: string;
  hideLabel?: boolean;
}

// The drawer already owns a surface, so the detail well is an inset fill rather
// than a second bordered card.
const DETAIL_SURFACE_CLASS_NAME = "rounded-lg border border-border/50 bg-muted/30 px-3 py-2.5";

function CommandGlyph() {
  return (
    <span
      aria-hidden="true"
      className="flex size-5 shrink-0 items-center justify-center rounded-md bg-foreground/[0.07] font-mono text-[10px] text-muted-foreground"
    >
      $
    </span>
  );
}

interface RoutineProposalDetails {
  readonly name: string | null;
  readonly instructions: string | null;
  readonly schedule: string | null;
  readonly timezone: string | null;
  readonly uses: ReadonlyArray<string>;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stringList(value: unknown): ReadonlyArray<string> {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

function capitalize(value: string) {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

/** An update review carries the routine it changes; a new routine has no id yet. */
export function isRoutineChange(args: unknown): boolean {
  return (
    typeof args === "object" &&
    args !== null &&
    typeof (args as Record<string, unknown>).routineId === "string"
  );
}

function routineInstructions(instructions: string | null, schedule: unknown): string | null {
  if (!instructions) return null;
  if (!schedule || typeof schedule !== "object") return instructions;
  const kind = (schedule as Record<string, unknown>).kind;
  const comma = instructions.indexOf(",");
  if (comma < 0) return instructions;
  const lead = instructions.slice(0, comma).trim();
  const task = instructions.slice(comma + 1).trim();
  if (!task) return instructions;
  const duplicatesSchedule =
    (kind === "daily" && /^(?:every day|every morning|daily)\b/i.test(lead)) ||
    (kind === "weekdays" && /^(?:every weekday|on weekdays|weekdays)\b/i.test(lead)) ||
    (kind === "weekly" &&
      /^every (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(lead));
  return duplicatesSchedule ? capitalize(task) : instructions;
}

function weekdayLabel(day: string, t: Translate): string {
  switch (day.toLowerCase()) {
    case "monday":
      return t("Monday");
    case "tuesday":
      return t("Tuesday");
    case "wednesday":
      return t("Wednesday");
    case "thursday":
      return t("Thursday");
    case "friday":
      return t("Friday");
    case "saturday":
      return t("Saturday");
    case "sunday":
      return t("Sunday");
    default:
      return capitalize(day);
  }
}

/** Translates the reviewer signals from `describeCommandApproval`; unknown labels pass through. */
function commandSignalLabel(signal: string, t: Translate): string {
  switch (signal) {
    case "Runs as root":
      return t("Runs as root");
    case "Deletes files":
      return t("Deletes files");
    case "Network access":
      return t("Network access");
    case "Publishes":
      return t("Publishes");
    case "Writes files":
      return t("Writes files");
    case "Changes permissions":
      return t("Changes permissions");
    default:
      return signal;
  }
}

// Describes only what the draft states. An unknown or missing schedule yields
// null rather than a guessed default.
function routineScheduleText(schedule: unknown, t: Translate, locale: string): string | null {
  if (!schedule || typeof schedule !== "object") return null;
  const record = schedule as Record<string, unknown>;
  // Trigger routines have no time: they run on a webhook call or a matching email.
  if (isTriggerSchedule(record)) return routineApprovalSummary({ schedule }, t).schedule;
  const time = stringField(record, "time");
  if (!time) return null;
  if (record.kind === "once") {
    const date = stringField(record, "date");
    const match = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
    if (!match) return null;
    const day = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" }).format(
      new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
    );
    return t("Once {date} at {time}", { date: day, time });
  }
  if (record.kind === "daily") return t("Every day at {time}", { time });
  if (record.kind === "weekdays") return t("Weekdays at {time}", { time });
  if (record.kind === "interval" && typeof record.everyMinutes === "number") {
    const interval = routineIntervalLabel(record.everyMinutes, t);
    const until = stringField(record, "until");
    return until
      ? t("{interval}, {time} – {until}", { interval, time, until })
      : t("{interval} from {time}", { interval, time });
  }
  if (record.kind === "weekly") {
    const days = stringList(record.weekdays).map((day) => weekdayLabel(day, t));
    if (days.length === 0) return null;
    const dayList = new Intl.ListFormat(locale, { type: "conjunction" }).format(days);
    return t("Every {days} at {time}", { days: dayList, time });
  }
  return null;
}

function isTriggerSchedule(schedule: unknown): boolean {
  if (!schedule || typeof schedule !== "object") return false;
  const kind = (schedule as Record<string, unknown>).kind;
  return kind === "webhook" || kind === "email";
}

export function routineProposalDetails(
  args: unknown,
  t: Translate = englishTranslator.translate,
  locale: string = englishTranslator.locale,
): RoutineProposalDetails | null {
  if (!args || typeof args !== "object") return null;
  const record = args as Record<string, unknown>;
  const details = {
    name: stringField(record, "name"),
    instructions: routineInstructions(stringField(record, "instructions"), record.schedule),
    schedule: routineScheduleText(record.schedule, t, locale),
    // A timezone says nothing about a routine that runs on an outside event.
    timezone: isTriggerSchedule(record.schedule) ? null : stringField(record, "timezone"),
    uses: [...stringList(record.skillNames), ...stringList(record.connectorNames)],
  };
  return details.name || details.instructions || details.schedule ? details : null;
}

function RoutineProposal({
  args,
  className,
  hideLabel,
  label,
  pendingCount,
}: {
  args: unknown;
  className: string | undefined;
  hideLabel: boolean;
  label: string;
  pendingCount: number;
}) {
  const { t, locale } = useI18n();
  const details = routineProposalDetails(args, t, locale);
  return (
    <div
      aria-label={label}
      className={cn("flex min-w-0 flex-1 flex-col gap-2", className)}
      role="group"
    >
      {!hideLabel ? (
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-medium text-foreground">
            {isRoutineChange(args) ? t("Review routine changes") : t("Review routine")}
          </span>
          {pendingCount > 1 ? (
            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">
              1/{pendingCount}
            </span>
          ) : null}
        </div>
      ) : null}
      {details ? (
        <div
          aria-label={t("Routine details")}
          className="flex min-w-0 flex-col gap-2.5"
          data-testid="routine-proposal"
        >
          {details.name ? (
            <p className="min-w-0 text-base font-semibold leading-5 text-foreground">
              {details.name}
            </p>
          ) : null}
          {details.schedule ? (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <ClockIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">
                {details.schedule}
                {details.timezone ? (
                  <span className="text-muted-foreground"> · {details.timezone}</span>
                ) : null}
              </span>
            </p>
          ) : null}
          {details.instructions ? (
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">{t("What it does")}</p>
              <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap break-words text-sm leading-5 text-foreground/90">
                {details.instructions}
              </p>
            </div>
          ) : null}
          {details.uses.length > 0 ? (
            <p className="min-w-0 truncate text-[11px] text-muted-foreground">
              {t("Uses {list}", { list: details.uses.join(", ") })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs leading-5 text-muted-foreground">
          {t(
            "The routine details did not come through. Read the bot's last message before creating it.",
          )}
        </p>
      )}
    </div>
  );
}

export const ComposerPendingApprovalPanel = memo(function ComposerPendingApprovalPanel({
  approval,
  botName,
  pendingCount,
  className,
  hideLabel = false,
}: ComposerPendingApprovalPanelProps) {
  const { t } = useI18n();
  const isProductFeedback = approval.toolName === AKERU_PRODUCT_FEEDBACK_TOOL_NAME;
  const isRoutine = approval.toolName === AKERU_CREATE_ROUTINE_TOOL_NAME;
  // The heading says what the bot wants in plain words; the raw command, path,
  // or arguments stay folded behind "Details".
  const label = isRoutine
    ? t("Routine approval")
    : isProductFeedback
      ? t("Review product feedback")
      : approvalHeadline(approval, botName, t);
  const detail = approvalDetails(approval);
  const command = approval.requestKind === "command" ? detail : null;
  const details = command ? describeCommandApproval(command, approval.args) : null;

  if (isRoutine) {
    return (
      <RoutineProposal
        args={approval.args}
        className={className}
        hideLabel={hideLabel}
        label={label}
        pendingCount={pendingCount}
      />
    );
  }

  return (
    <div
      aria-label={label}
      className={cn("flex min-w-0 flex-1 flex-col gap-1.5", className)}
      role="group"
    >
      {!hideLabel ? (
        <div className="flex w-full min-w-0 items-center gap-2">
          <span className="text-xs font-medium text-foreground">{label}</span>
          {pendingCount > 1 ? (
            <span className="ml-auto shrink-0 text-[10px] font-medium text-muted-foreground tabular-nums">
              1/{pendingCount}
            </span>
          ) : null}
        </div>
      ) : null}
      {details && details.signals.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-0.5">
          {details.signals.map((signal) => (
            <span
              className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
              key={signal}
            >
              {commandSignalLabel(signal, t)}
            </span>
          ))}
        </div>
      ) : null}
      {detail ? (
        <details className="group w-full min-w-0">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-[11px] font-medium text-muted-foreground marker:content-none hover:text-foreground">
            {t("Details")}
            <ChevronDownIcon
              aria-hidden="true"
              className="size-3 transition-transform group-open:rotate-180"
            />
          </summary>
          <div className={cn("mt-1.5 flex min-w-0 flex-col gap-2", DETAIL_SURFACE_CLASS_NAME)}>
            <div className="flex min-w-0 items-start gap-2">
              {command ? <CommandGlyph /> : null}
              <code
                aria-label={t("Details")}
                className="block max-h-40 min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/90 [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 [&::-webkit-scrollbar]:h-1.5"
                data-approval-detail="complete"
                tabIndex={0}
              >
                {detail}
              </code>
            </div>
            {details?.workingDirectory || details?.reason ? (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                {details.workingDirectory ? (
                  <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
                    {details.workingDirectory}
                  </span>
                ) : null}
                {details.reason ? (
                  <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                    {details.reason}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
});
