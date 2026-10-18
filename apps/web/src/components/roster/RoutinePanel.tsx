import { useEffect, useRef, useState } from "react";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Clock3Icon,
  PlusIcon,
} from "lucide-react";
import {
  absoluteRunTime,
  boundedRunHistory,
  isRoutineTriggerFrequency,
  relativeRunTime,
  routineDateLabel,
  routineIntervalLabel,
  routineOnceInPast,
  routineRunTriggerLabel,
  routineStateNote,
  routineStatus,
  runStatusTone,
  runSummaryLine,
  type RoutineAdapterBot,
  type RoutineAdapterDraft,
  type RoutineAdapterFrequency,
  type RoutineAdapterItem,
  type RoutineAdapterProject,
  type RoutineAdapterRun,
  type RoutineAdapterRunStatus,
} from "@akeru/client-runtime/routines";
import type { MessageKey } from "@akeru/client-runtime/i18n";
import {
  ROUTINE_INTERVAL_MINUTES,
  RoutineId,
  type EnvironmentId,
  type RoutineMailbox,
} from "@akeru/contracts";

import { useI18n } from "../../i18n";
import { CheckInsSection, type CheckInsSectionProps } from "./CheckInsSection";
import { routineScheduleText, useRoutineI18n } from "./routineI18n";
import {
  RoutineEmailFields,
  RoutineEmailTriggerDetail,
  RoutineWebhookUrlView,
  routineEmailMailboxMissing,
  routineScheduleWithFrequency,
  routineWebhookReach,
  routineWebhookUrl,
} from "./RoutineTriggers";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export interface RoutinePanelProps {
  readonly botName: string;
  readonly listRequest?: number;
  readonly status: "loading" | "ready" | "error" | "unavailable";
  readonly error?: string | null;
  readonly routines?: readonly RoutineAdapterItem[];
  readonly projectOptions?: readonly RoutineAdapterProject[];
  /**
   * Other bots a routine can hand its work to. The owner is always offered first.
   * A bot with `canTakeWork: false` shows disabled with the reason.
   */
  readonly delegateOptions?: readonly RoutineAdapterBot[];
  readonly skillOptions?: readonly string[];
  readonly connectorOptions?: readonly string[];
  readonly busyRoutineId?: string | null;
  readonly onCreate?: (draft: RoutineAdapterDraft) => void | Promise<void>;
  /** True when routines cannot be created yet because the bot's chat has not started. */
  readonly createNeedsChat?: boolean;
  readonly onUpdate?: (routineId: string, draft: RoutineAdapterDraft) => void | Promise<void>;
  readonly onDryRun?: (routineId: string) => void;
  readonly onApproveProcedure?: (routineId: string) => void;
  readonly onRunNow?: (routineId: string) => void;
  readonly onSetEnabled?: (routineId: string, enabled: boolean) => void;
  readonly onSetPaused?: (routineId: string, paused: boolean) => void;
  readonly onDelete?: (routineId: string) => void | Promise<void>;
  /**
   * The environment the routines live in, used to load mailboxes and webhook URLs.
   * Webhook URLs resolve against the primary environment's origin.
   */
  readonly environmentId?: EnvironmentId | null;
  /** Opens the settings section where mailboxes connect. */
  readonly onOpenEmailSettings?: () => void;
  /** The bot's follow-ups and check-ins, shown above its routines while the list is open. */
  readonly checkIns?: CheckInsSectionProps;
}

const EMPTY_ROUTINES: readonly RoutineAdapterItem[] = [];
const EMPTY_PROJECT_OPTIONS: readonly RoutineAdapterProject[] = [];
const EMPTY_DELEGATE_OPTIONS: readonly RoutineAdapterBot[] = [];

const WEEKDAYS: readonly MessageKey[] = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const FREQUENCIES: readonly RoutineAdapterFrequency[] = [
  "once",
  "daily",
  "weekdays",
  "weekly",
  "interval",
  "webhook",
  "email",
];
const FREQUENCY_LABELS: Record<RoutineAdapterFrequency, MessageKey> = {
  once: "Once",
  daily: "Daily",
  weekdays: "Weekdays",
  weekly: "Weekly",
  interval: "Interval",
  webhook: "When a webhook is called",
  email: "When an email arrives",
};
/** Day chips read Monday first; values stay `Date#getDay` indices. */
const WEEKDAY_CHIP_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
/** The "Done by" value that means the routine's own bot; bot ids never take this form. */
const OWNER_DELEGATE_VALUE = ":owner";

/** The days a weekly routine form shows as chosen, Monday first. */
export function routineFormWeekdays(schedule: {
  readonly weekday: number | null;
  readonly weekdays?: ReadonlyArray<number>;
}): readonly number[] {
  return sortWeekdays(schedule.weekdays ?? [schedule.weekday ?? 1]);
}

/**
 * Toggles one day of a weekly routine. A routine runs on at least one day, so
 * removing the last chosen day returns the same list unchanged.
 */
export function toggleRoutineWeekday(days: readonly number[], day: number): readonly number[] {
  if (!days.includes(day)) return sortWeekdays([...days, day]);
  if (days.length === 1) return days;
  return days.filter((candidate) => candidate !== day);
}

function sortWeekdays(days: ReadonlyArray<number>): readonly number[] {
  return [...new Set(days)].toSorted((left, right) => ((left + 6) % 7) - ((right + 6) % 7));
}

const RUN_STATUS_DOT = {
  success: "bg-success",
  error: "bg-destructive",
  info: "bg-info",
  secondary: "bg-muted-foreground",
  warning: "bg-warning",
} as const;

/** How one run reads at a glance: its chip wording, its badge colour, and its history dot. */
export function runStatusPresentation(status: RoutineAdapterRunStatus) {
  const tone = runStatusTone(status);
  return { ...tone, dot: RUN_STATUS_DOT[tone.variant] };
}

/**
 * The routine focus lands on once a deleted one is gone: the row that takes its
 * place in the list, else the row above it, else nothing — meaning the Routines
 * heading, because the list it would have returned to is now empty.
 */
export function focusTargetAfterRoutineDelete(
  routineIds: readonly string[],
  deletedId: string,
): string | null {
  const index = routineIds.indexOf(deletedId);
  if (index === -1) return routineIds[0] ?? null;
  return routineIds[index + 1] ?? routineIds[index - 1] ?? null;
}

function editDraft(routine: RoutineAdapterItem): RoutineAdapterDraft {
  return {
    name: routine.name,
    prompt: routine.prompt,
    projectId: routine.projectId,
    sandbox: routine.sandbox,
    schedule: routine.schedule,
    approval: routine.approval,
    skills: routine.skills,
    connectors: routine.connectors,
    delegateToBotId: routine.delegateToBotId,
  };
}

/** Most environments have a single workspace, so the picker only appears when there is a choice. */
export function showsWorkspacePicker(options: readonly RoutineAdapterProject[]) {
  return options.length > 1;
}

function csv(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** The draft a brand-new routine starts from, in the viewer's own timezone. */
function blankDraft(projectOptions: readonly RoutineAdapterProject[]): RoutineAdapterDraft {
  return {
    name: "",
    prompt: "",
    projectId: projectOptions[0]?.id ?? "",
    sandbox: "local",
    schedule: {
      frequency: "daily",
      time: "09:00",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      weekday: null,
    },
    approval: "approval-required",
    skills: [],
    connectors: [],
    delegateToBotId: null,
  };
}

/**
 * Whether a routine form should close for this open change. A form mid-save holds
 * itself open: every dismissal — Escape, an outside press, the corner X, Cancel —
 * unmounts the guard on the submit already in flight, and a second submit mints a
 * second routine. Only the save that finishes closes it.
 */
export function routineFormClosesOnOpenChange(open: boolean, saving: boolean) {
  return !open && !saving;
}

/** The one routine form, opened either to create a routine or to edit the one you opened. */
function RoutineFormDialog({
  title,
  submitLabel,
  initialDraft,
  botName,
  projectOptions,
  delegateOptions,
  mailboxes,
  onOpenEmailSettings,
  onClose,
  onSubmit,
}: {
  readonly title: MessageKey;
  readonly submitLabel: MessageKey;
  readonly initialDraft: RoutineAdapterDraft;
  readonly botName: string;
  readonly projectOptions: readonly RoutineAdapterProject[];
  readonly delegateOptions: readonly RoutineAdapterBot[];
  /** Null until the mailbox list has loaded. */
  readonly mailboxes: readonly RoutineMailbox[] | null;
  readonly onOpenEmailSettings?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onSubmit?: (draft: RoutineAdapterDraft) => void | Promise<void>;
}) {
  const { t, formatDate } = useI18n();
  const [draft, setDraft] = useState(() => initialDraft);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState(false);
  const onceInPast = routineOnceInPast(draft.schedule);
  const trigger = isRoutineTriggerFrequency(draft.schedule.frequency);
  const mailboxMissing = routineEmailMailboxMissing(draft.schedule, mailboxes);
  const save = async () => {
    if (!onSubmit || savingRef.current) return;
    savingRef.current = true;
    setSaveError(false);
    setSaving(true);
    try {
      await onSubmit(draft);
      onClose();
    } catch {
      setSaveError(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      disablePointerDismissal={saving}
      onOpenChange={(open) => {
        if (routineFormClosesOnOpenChange(open, saving)) onClose();
      }}
    >
      <DialogPopup className="max-h-[min(42rem,90dvh)] max-w-lg flex-col overflow-hidden">
        <DialogHeader className="border-b px-6 py-5">
          <DialogTitle>{t(title)}</DialogTitle>
        </DialogHeader>
        <DialogPanel className="space-y-4 px-6 py-5">
          <label className="block space-y-1.5 text-sm">
            <span>{t("Name")}</span>
            <Input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span>{t("Instructions")}</span>
            <Textarea
              value={draft.prompt}
              onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
            />
          </label>
          <div className={`grid gap-3 ${trigger ? "grid-cols-1" : "grid-cols-2"}`}>
            <label className="space-y-1.5 text-sm">
              <span>{t("Schedule")}</span>
              <Select
                value={draft.schedule.frequency}
                onValueChange={(value) => {
                  if (!value) return;
                  setDraft({
                    ...draft,
                    schedule: routineScheduleWithFrequency(
                      draft.schedule,
                      value as RoutineAdapterFrequency,
                      mailboxes,
                    ),
                  });
                }}
              >
                <SelectTrigger aria-label={t("Schedule")} className="w-full">
                  <SelectValue>{t(FREQUENCY_LABELS[draft.schedule.frequency])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {FREQUENCIES.map((frequency) => (
                    <SelectItem key={frequency} value={frequency}>
                      {t(FREQUENCY_LABELS[frequency])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
            {trigger ? null : (
              <label className="space-y-1.5 text-sm">
                <span>
                  {draft.schedule.frequency === "interval" ? t("Starting at") : t("Time")}
                </span>
                <Input
                  type="time"
                  value={draft.schedule.time}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      schedule: { ...draft.schedule, time: event.target.value },
                    })
                  }
                />
              </label>
            )}
          </div>
          {draft.schedule.frequency === "webhook" ? (
            <p className="text-xs text-muted-foreground">
              {t("Save the routine, then copy its webhook URL from the routine details.")}
            </p>
          ) : null}
          {draft.schedule.frequency === "email" ? (
            <RoutineEmailFields
              schedule={draft.schedule}
              mailboxes={mailboxes}
              onChange={(schedule) => setDraft({ ...draft, schedule })}
              onOpenEmailSettings={onOpenEmailSettings}
            />
          ) : null}
          {draft.schedule.frequency === "once" ? (
            <label className="block space-y-1.5 text-sm">
              <span>{t("Date")}</span>
              <Input
                type="date"
                value={draft.schedule.date ?? ""}
                onChange={(event) =>
                  setDraft({ ...draft, schedule: { ...draft.schedule, date: event.target.value } })
                }
              />
              {onceInPast ? (
                <span className="block text-xs text-destructive">
                  {t("Choose a date and time in the future.")}
                </span>
              ) : null}
            </label>
          ) : null}
          {draft.schedule.frequency === "interval" ? (
            <label className="block space-y-1.5 text-sm">
              <span>{t("Repeat every")}</span>
              <Select
                value={draft.schedule.everyMinutes ?? 60}
                onValueChange={(minutes) => {
                  if (minutes === null) return;
                  setDraft({ ...draft, schedule: { ...draft.schedule, everyMinutes: minutes } });
                }}
              >
                <SelectTrigger aria-label={t("Repeat every")} className="w-full">
                  <SelectValue>
                    {routineIntervalLabel(draft.schedule.everyMinutes ?? 60, t)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {ROUTINE_INTERVAL_MINUTES.map((minutes) => (
                    <SelectItem key={minutes} value={minutes}>
                      {routineIntervalLabel(minutes, t)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
          ) : null}
          {draft.schedule.frequency === "interval" ? (
            <div className="grid grid-cols-2 items-end gap-3">
              <label className="flex h-9 items-center gap-2 text-sm">
                <Switch
                  checked={Boolean(draft.schedule.until)}
                  onCheckedChange={(checked) =>
                    setDraft({
                      ...draft,
                      schedule: { ...draft.schedule, until: checked ? "22:00" : null },
                    })
                  }
                />
                <span>{t("Only between")}</span>
              </label>
              {draft.schedule.until ? (
                <label className="space-y-1.5 text-sm">
                  <span>{t("Until")}</span>
                  <Input
                    type="time"
                    value={draft.schedule.until}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        schedule: { ...draft.schedule, until: event.target.value || null },
                      })
                    }
                  />
                </label>
              ) : null}
            </div>
          ) : null}
          {draft.schedule.frequency === "weekly" ? (
            <fieldset className="space-y-1.5 text-sm">
              <legend className="mb-1.5">{t("Days")}</legend>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_CHIP_ORDER.map((day) => {
                  const days = routineFormWeekdays(draft.schedule);
                  const selected = days.includes(day);
                  return (
                    <Button
                      key={day}
                      type="button"
                      size="sm"
                      variant={selected ? "default" : "outline"}
                      className="min-w-12"
                      aria-pressed={selected}
                      aria-label={t(WEEKDAYS[day] ?? "Monday")}
                      onClick={() => {
                        const next = toggleRoutineWeekday(days, day);
                        if (next === days) return;
                        setDraft({
                          ...draft,
                          schedule: { ...draft.schedule, weekday: next[0] ?? 1, weekdays: next },
                        });
                      }}
                    >
                      {/* 2026-01-04 is a Sunday, so day N lands on the right weekday. */}
                      {formatDate(new Date(2026, 0, 4 + day), { weekday: "short" })}
                    </Button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          {trigger ? null : (
            <label className="block space-y-1.5 text-sm">
              <span>{t("Timezone")}</span>
              <Input
                value={draft.schedule.timezone}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    schedule: { ...draft.schedule, timezone: event.target.value },
                  })
                }
              />
            </label>
          )}
          {showsWorkspacePicker(projectOptions) ? (
            <label className="block space-y-1.5 text-sm">
              <span>{t("Folder")}</span>
              <Select
                value={draft.projectId}
                onValueChange={(projectId) => projectId && setDraft({ ...draft, projectId })}
              >
                <SelectTrigger aria-label={t("Folder")} className="w-full">
                  <SelectValue>
                    {projectOptions.find((project) => project.id === draft.projectId)?.name ?? ""}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projectOptions.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
          ) : !draft.projectId ? (
            <p className="text-xs text-muted-foreground">
              {t("Finish setting up Akeru Bot on your computer before creating a routine.")}
            </p>
          ) : null}
          {delegateOptions.length > 0 || draft.delegateToBotId !== null ? (
            <label className="block space-y-1.5 text-sm">
              <span>{t("Done by")}</span>
              <Select
                value={draft.delegateToBotId ?? OWNER_DELEGATE_VALUE}
                onValueChange={(value) => {
                  if (value === null) return;
                  setDraft({
                    ...draft,
                    delegateToBotId: value === OWNER_DELEGATE_VALUE ? null : value,
                  });
                }}
              >
                <SelectTrigger aria-label={t("Done by")} className="w-full">
                  <SelectValue>
                    {draft.delegateToBotId === null
                      ? botName
                      : (delegateOptions.find((bot) => bot.id === draft.delegateToBotId)?.name ??
                        t("Unknown bot"))}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={OWNER_DELEGATE_VALUE}>{botName}</SelectItem>
                  {delegateOptions.map((bot) =>
                    bot.canTakeWork === false ? (
                      <SelectItem key={bot.id} value={bot.id} disabled>
                        {`${bot.name}, ${t("Cannot take handed-off work")}`}
                      </SelectItem>
                    ) : (
                      <SelectItem key={bot.id} value={bot.id}>
                        {bot.name}
                      </SelectItem>
                    ),
                  )}
                  {draft.delegateToBotId !== null &&
                  !delegateOptions.some((bot) => bot.id === draft.delegateToBotId) ? (
                    <SelectItem value={draft.delegateToBotId}>{t("Unknown bot")}</SelectItem>
                  ) : null}
                </SelectPopup>
              </Select>
            </label>
          ) : null}
          <label className="block space-y-1.5 text-sm">
            <span>{t("Skills")}</span>
            <Input
              value={draft.skills.join(", ")}
              onChange={(event) => setDraft({ ...draft, skills: csv(event.target.value) })}
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span>{t("Connectors")}</span>
            <Input
              value={draft.connectors.join(", ")}
              onChange={(event) => setDraft({ ...draft, connectors: csv(event.target.value) })}
            />
          </label>
        </DialogPanel>
        {saveError ? (
          <p role="alert" className="px-6 text-sm text-destructive">
            {t("Could not save routine")}. {t("Try again")}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={saving} />}>
            {t("Cancel")}
          </DialogClose>
          <Button
            disabled={
              saving ||
              !draft.name.trim() ||
              !draft.prompt.trim() ||
              !draft.projectId ||
              onceInPast ||
              mailboxMissing
            }
            onClick={() => void save()}
          >
            {saving ? t("Saving") : t(submitLabel)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** A relative time that keeps its exact instant one hover away. */
function RunTime({ value, className }: { readonly value: string; readonly className?: string }) {
  const i18n = useRoutineI18n();
  const absolute = absoluteRunTime(value, i18n);
  if (!absolute) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className={className}>{relativeRunTime(value, Date.now(), i18n)}</span>}
      />
      <TooltipPopup side="top">{absolute}</TooltipPopup>
    </Tooltip>
  );
}

/** The outcome of one run on a single line: status, when, and what it said. */
function RunLine({ run }: { readonly run: RoutineAdapterRun }) {
  const i18n = useRoutineI18n();
  const presentation = runStatusPresentation(run.status);
  const triggerLabel = routineRunTriggerLabel(run.trigger, i18n.t);
  return (
    <li className="flex items-baseline gap-2 text-xs">
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${presentation.dot}`} />
      <span className="sr-only">{i18n.t(presentation.label)}</span>
      <RunTime value={run.startedAt} className="shrink-0 tabular-nums text-muted-foreground" />
      <span className={`min-w-0 flex-1 truncate ${run.error ? "text-destructive" : ""}`}>
        {triggerLabel ? (
          <span className="text-muted-foreground">{`${triggerLabel} · `}</span>
        ) : null}
        {runSummaryLine(run, i18n)}
      </span>
    </li>
  );
}

/** Past runs, newest first, kept out of the way behind their own count until asked for. */
function RunHistory({ runs }: { readonly runs: readonly RoutineAdapterRun[] }) {
  const { plural } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (runs.length === 0) return null;

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronDownIcon
          aria-hidden
          className={`size-3 transition-transform ${expanded ? "" : "-rotate-90"}`}
        />
        {plural(runs.length, { one: "{count} run", other: "{count} runs" })}
      </button>
      {expanded ? (
        <ul className="mt-1.5 space-y-1">
          {boundedRunHistory(runs).map((run) => (
            <RunLine key={run.id} run={run} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** When the routine next runs, or why it is not going to. */
function NextRunLine({ routine }: { readonly routine: RoutineAdapterItem }) {
  const { t } = useI18n();
  const stateNote = routineStateNote(routine);
  if (stateNote) {
    return <p className="text-xs text-muted-foreground">{t(stateNote)}</p>;
  }
  // A trigger routine has no next run; the schedule line above already names its trigger.
  if (isRoutineTriggerFrequency(routine.schedule.frequency)) return null;
  if (!routine.nextRunAt) {
    return <p className="text-xs text-muted-foreground">{t("No next run scheduled.")}</p>;
  }
  return (
    <p className="text-xs text-muted-foreground">
      {t("Next run")} <RunTime value={routine.nextRunAt} className="text-foreground" />
    </p>
  );
}

/** One card in the list: what it is, when it runs next, how it last went, and the way back on. */
function RoutineCard({
  routine,
  busy,
  onOpen,
  onSetEnabled,
  onSetPaused,
}: {
  readonly routine: RoutineAdapterItem;
  readonly busy: boolean;
  readonly onOpen: () => void;
} & Pick<RoutinePanelProps, "onSetEnabled" | "onSetPaused">) {
  const i18n = useRoutineI18n();
  const { t } = i18n;
  const status = routineStatus(routine);
  const latest = routine.latestRun;
  const dormant = routine.paused || !routine.enabled;
  // A routine only offers the switch it is actually missing: a paused one resumes,
  // a turned-off one turns on, and a never-approved one is approved from its detail.
  const reverse = routine.paused
    ? "resume"
    : !routine.enabled && routine.procedureApproved && !routine.done
      ? "enable"
      : null;

  return (
    <div
      data-routine-card={routine.id}
      className={`rounded-lg border px-2 py-2 ${dormant ? "border-border/60 bg-muted/20" : "border-border"}`}
    >
      <button
        type="button"
        aria-label={t("Open {name}", { name: routine.name })}
        data-routine-row={routine.id}
        onClick={onOpen}
        className="flex w-full items-center gap-3 rounded-md px-1 py-1 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Clock3Icon
          aria-hidden
          className={`size-4 shrink-0 ${dormant ? "text-muted-foreground/60" : "text-muted-foreground"}`}
        />
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-sm font-medium ${dormant ? "text-muted-foreground" : ""}`}
          >
            {routine.name}
          </span>
          <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
            {routineScheduleText(routine.schedule, i18n)}
          </span>
        </span>
        <Badge size="sm" variant={status.variant}>
          {t(status.label)}
        </Badge>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
      </button>

      <div className="mt-1 space-y-1.5 pl-8">
        <NextRunLine routine={routine} />
        {latest ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <Badge size="sm" variant={runStatusPresentation(latest.status).variant}>
              {t(runStatusPresentation(latest.status).label)}
            </Badge>
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {runSummaryLine(latest, i18n)}
                  </span>
                }
              />
              <TooltipPopup side="top" className="max-w-80">
                {runSummaryLine(latest, i18n)}
              </TooltipPopup>
            </Tooltip>
          </div>
        ) : null}
        {routine.runHistory.length > 0 || reverse ? (
          <div className="flex items-center justify-between gap-2">
            <RunHistory runs={routine.runHistory} />
            {reverse === "resume" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !onSetPaused}
                onClick={() => onSetPaused?.(routine.id, false)}
              >
                {t("Resume")}
              </Button>
            ) : reverse === "enable" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !onSetEnabled}
                onClick={() => onSetEnabled?.(routine.id, true)}
              >
                {t("Enable")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The opened routine: its instruction, its cadence, its last result, then what you can do to it. */
export function RoutineDetail({
  routine,
  projectName,
  doneBy = null,
  mailboxes = null,
  webhook = null,
  busy,
  onBack,
  onEdit,
  onDeleteRequest,
  ...actions
}: {
  readonly routine: RoutineAdapterItem;
  /** Null when the environment has one workspace, so naming it says nothing. */
  readonly projectName: string | null;
  /** The bot that does each run's work, when it is not the owner. */
  readonly doneBy?: string | null;
  /** Connected mailboxes, for an email routine; null until loaded. */
  readonly mailboxes?: readonly RoutineMailbox[] | null;
  /** A webhook routine's URL and reach; null when it cannot be looked up. */
  readonly webhook?: {
    readonly url: string | null;
    readonly reach: "public" | "network" | "local";
    readonly error: string | null;
  } | null;
  readonly busy: boolean;
  readonly onBack: () => void;
  readonly onEdit: () => void;
  readonly onDeleteRequest: () => void;
} & Pick<
  RoutinePanelProps,
  "onApproveProcedure" | "onDryRun" | "onRunNow" | "onSetEnabled" | "onSetPaused"
>) {
  const i18n = useRoutineI18n();
  const { t } = i18n;
  const status = routineStatus(routine);
  const latest = routine.latestRun;
  const latestTrigger = latest ? routineRunTriggerLabel(latest.trigger, t) : null;
  const frequency = routine.schedule.frequency;

  return (
    <div data-testid="routine-detail">
      <div className="flex items-center gap-2">
        <Button
          aria-label={t("Back to routines")}
          data-routine-back=""
          size="icon-sm"
          variant="ghost"
          onClick={onBack}
        >
          <ChevronLeftIcon />
        </Button>
        <h4 className="min-w-0 flex-1 truncate text-sm font-medium">{routine.name}</h4>
        <Badge size="sm" variant={status.variant}>
          {t(status.label)}
        </Badge>
      </div>

      <div className="mt-4 space-y-4">
        <section>
          <h5 className="text-xs font-medium text-muted-foreground">{t("Instructions")}</h5>
          <p className="mt-1 whitespace-pre-wrap text-sm">{routine.prompt}</p>
        </section>

        <section>
          <h5 className="text-xs font-medium text-muted-foreground">{t("When to run")}</h5>
          <p className="mt-1 flex items-center gap-1.5 text-sm">
            <Clock3Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            {routineScheduleText(routine.schedule, i18n)}
          </p>
          <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
            {frequency === "email" ? (
              <RoutineEmailTriggerDetail schedule={routine.schedule} mailboxes={mailboxes} />
            ) : null}
            <div className="flex gap-2">
              <dt>{t("Next run")}</dt>
              <dd className="text-foreground">
                {frequency === "webhook"
                  ? t("When a webhook is called")
                  : frequency === "email"
                    ? t("When an email arrives")
                    : routineDateLabel(routine.nextRunAt, i18n)}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt>{t("Last run")}</dt>
              <dd className="text-foreground">
                {/* A trigger routine is never scheduled, so before its first run it has simply never run. */}
                {isRoutineTriggerFrequency(frequency) && !routine.lastRunAt
                  ? t("Never")
                  : routineDateLabel(routine.lastRunAt, i18n)}
              </dd>
            </div>
            {projectName !== null ? (
              <div className="flex gap-2">
                <dt>{t("Folder")}</dt>
                <dd className="min-w-0 truncate text-foreground">{projectName}</dd>
              </div>
            ) : null}
            {doneBy !== null ? (
              <div className="flex gap-2">
                <dt>{t("Done by")}</dt>
                <dd className="min-w-0 truncate text-foreground">{doneBy}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        {frequency === "webhook" && webhook ? (
          <RoutineWebhookUrlView url={webhook.url} reach={webhook.reach} error={webhook.error} />
        ) : null}

        {latest ? (
          <section>
            <h5 className="text-xs font-medium text-muted-foreground">{t("Latest run")}</h5>
            <div className="mt-1 flex items-center gap-1.5">
              <Badge size="sm" variant={runStatusPresentation(latest.status).variant}>
                {t(runStatusPresentation(latest.status).label)}
              </Badge>
              <RunTime value={latest.startedAt} className="text-xs text-muted-foreground" />
              {latestTrigger ? (
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  {latestTrigger}
                </span>
              ) : null}
            </div>
            <p className={`mt-1 text-sm ${latest.error ? "text-destructive" : ""}`}>
              {runSummaryLine(latest, i18n)}
            </p>
            <div className="mt-2">
              <RunHistory runs={routine.runHistory} />
            </div>
          </section>
        ) : null}

        {!routine.procedureApproved ? (
          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
            <p className="text-xs text-muted-foreground">
              {t("This routine runs only once you approve its procedure.")}
            </p>
            <Button
              className="mt-2"
              size="xs"
              disabled={busy || !actions.onApproveProcedure}
              onClick={() => actions.onApproveProcedure?.(routine.id)}
            >
              {t("Approve procedure")}
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
          {routine.paused ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !actions.onSetPaused}
              onClick={() => actions.onSetPaused?.(routine.id, false)}
            >
              {t("Resume")}
            </Button>
          ) : !routine.enabled && routine.procedureApproved && !routine.done ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !actions.onSetEnabled}
              onClick={() => actions.onSetEnabled?.(routine.id, true)}
            >
              {t("Enable")}
            </Button>
          ) : routine.enabled ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !actions.onSetPaused}
              onClick={() => actions.onSetPaused?.(routine.id, true)}
            >
              {t("Pause")}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={busy || !actions.onDryRun}
            onClick={() => actions.onDryRun?.(routine.id)}
          >
            {t("Test")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busy || !routine.procedureApproved || !actions.onRunNow}
            onClick={() => actions.onRunNow?.(routine.id)}
          >
            {t("Run now")}
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={onEdit}>
            {t("Edit")}
          </Button>
          <Button size="xs" variant="destructive-outline" disabled={busy} onClick={onDeleteRequest}>
            {t("Delete")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function RoutinePanel({
  botName,
  listRequest = 0,
  status,
  error,
  routines = EMPTY_ROUTINES,
  projectOptions = EMPTY_PROJECT_OPTIONS,
  delegateOptions = EMPTY_DELEGATE_OPTIONS,
  busyRoutineId = null,
  onCreate,
  createNeedsChat = false,
  onUpdate,
  onDelete,
  environmentId = null,
  onOpenEmailSettings,
  checkIns,
  ...actions
}: RoutinePanelProps) {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const [editorRoutine, setEditorRoutine] = useState<RoutineAdapterItem | null>(null);
  const [deleteRoutine, setDeleteRoutine] = useState<RoutineAdapterItem | null>(null);
  const [deletingRoutineId, setDeletingRoutineId] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteBusyRef = useRef(false);
  const [deleteError, setDeleteError] = useState(false);
  const [openRoutineId, setOpenRoutineId] = useState<string | null>(null);
  // A list request (a receipt opening the routine list) lands on the heading,
  // not on the row of the routine it closed.
  const listRequested = useRef(false);
  useEffect(() => {
    if (listRequest === 0) return;
    setOpenRoutineId((current) => {
      if (current !== null) listRequested.current = true;
      return null;
    });
  }, [listRequest]);
  const openRoutine = routines.find((routine) => routine.id === openRoutineId) ?? null;
  // Mailboxes and webhook URLs load only while a form or a trigger routine is open.
  const wantsMailboxes =
    creating || editorRoutine !== null || openRoutine?.schedule.frequency === "email";
  const mailboxQuery = useEnvironmentQuery(
    environmentId && wantsMailboxes
      ? serverEnvironment.routineMailboxes({ environmentId, input: {} })
      : null,
  );
  const mailboxes = mailboxQuery.data?.mailboxes ?? null;
  const webhookRoutineId = openRoutine?.schedule.frequency === "webhook" ? openRoutine.id : null;
  const webhookQuery = useEnvironmentQuery(
    environmentId && webhookRoutineId
      ? serverEnvironment.routineWebhook({
          environmentId,
          input: { routineId: RoutineId.make(webhookRoutineId) },
        })
      : null,
  );
  const webhookUrl = webhookQuery.data
    ? routineWebhookUrl(webhookQuery.data, resolvePrimaryEnvironmentHttpUrl)
    : null;
  const webhook = environmentId
    ? {
        url: webhookUrl,
        reach:
          webhookQuery.data && webhookUrl
            ? routineWebhookReach(webhookQuery.data, webhookUrl)
            : ("network" as const),
        error: webhookQuery.error,
      }
    : null;

  // Opening a routine replaces the list under the pointer, so focus follows it
  // in and returns to the row you came from rather than to the top of the page.
  const listRef = useRef<HTMLDivElement | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const previousOpenId = useRef<string | null>(null);
  // Deleting is the one close that cannot go back where it came from: the row is
  // on its way out of the projection. The delete names its survivor here, and
  // holds it past the close so the confirm dialog does not restore focus over it.
  const deletedFocusTarget = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (deletingRoutineId === null || routines.some((routine) => routine.id === deletingRoutineId))
      return;
    setOpenRoutineId(null);
    setDeletingRoutineId(null);
  }, [deletingRoutineId, routines]);
  useEffect(() => {
    if (openRoutineId !== null && previousOpenId.current === null) {
      detailRef.current?.querySelector<HTMLElement>("[data-routine-back]")?.focus();
    } else if (openRoutineId === null && previousOpenId.current !== null) {
      const target = listRequested.current
        ? null
        : deletedFocusTarget.current === undefined
          ? previousOpenId.current
          : deletedFocusTarget.current;
      listRequested.current = false;
      const rows =
        target === null
          ? []
          : (listRef.current?.querySelectorAll<HTMLElement>("[data-routine-row]") ?? []);
      let restored = false;
      for (const row of rows) {
        if (row.dataset.routineRow === target) {
          row.focus();
          restored = true;
          break;
        }
      }
      if (!restored) headingRef.current?.focus();
    }
    previousOpenId.current = openRoutineId;
  }, [openRoutineId]);

  // The environment cannot run routines, so there is nothing to show or act on.
  if (status === "unavailable") return null;

  return (
    <>
      {checkIns && openRoutine === null ? <CheckInsSection {...checkIns} /> : null}
      <section className="mt-6">
        {openRoutine === null ? (
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium" ref={headingRef} tabIndex={-1}>
              {t("Routines")}
            </h3>
            {onCreate && status === "ready" && routines.length > 0 ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("New routine")}
                onClick={() => setCreating(true)}
              >
                <PlusIcon aria-hidden />
              </Button>
            ) : null}
          </div>
        ) : null}
        {status === "loading" ? (
          <p className="mt-2 text-xs text-muted-foreground" aria-label={t("Loading routines")}>
            {t("Loading")}
          </p>
        ) : status === "error" ? (
          <p className="mt-2 text-xs text-destructive">{error || t("Could not load routines.")}</p>
        ) : openRoutine !== null ? (
          <div ref={detailRef}>
            <RoutineDetail
              routine={openRoutine}
              projectName={
                showsWorkspacePicker(projectOptions)
                  ? (projectOptions.find((project) => project.id === openRoutine.projectId)?.name ??
                    openRoutine.projectId)
                  : null
              }
              doneBy={
                openRoutine.delegateToBotId === null
                  ? null
                  : (delegateOptions.find((bot) => bot.id === openRoutine.delegateToBotId)?.name ??
                    t("Unknown bot"))
              }
              mailboxes={mailboxes}
              webhook={webhook}
              busy={busyRoutineId === openRoutine.id}
              onBack={() => setOpenRoutineId(null)}
              onEdit={() => setEditorRoutine(openRoutine)}
              onDeleteRequest={() => setDeleteRoutine(openRoutine)}
              {...(actions.onApproveProcedure
                ? { onApproveProcedure: actions.onApproveProcedure }
                : {})}
              {...(actions.onDryRun ? { onDryRun: actions.onDryRun } : {})}
              {...(actions.onRunNow ? { onRunNow: actions.onRunNow } : {})}
              {...(actions.onSetEnabled ? { onSetEnabled: actions.onSetEnabled } : {})}
              {...(actions.onSetPaused ? { onSetPaused: actions.onSetPaused } : {})}
            />
          </div>
        ) : routines.length === 0 ? (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {!onCreate && createNeedsChat
                ? t(
                    "Routines report to your chat with {botName}. Send {botName} a message to start the chat, then add a routine here.",
                    { botName },
                  )
                : t("None yet. Ask {botName} to create one.", { botName })}
            </p>
            {onCreate ? (
              // A quiet row, not a call to action: its label lines up with the
              // sheet's row labels and only the hover fill reaches past them.
              <Button
                variant="ghost"
                size="sm"
                className="-mx-2 mt-1 w-[calc(100%+1rem)] justify-start px-2 text-muted-foreground"
                onClick={() => setCreating(true)}
              >
                <PlusIcon aria-hidden />
                {t("New routine")}
              </Button>
            ) : null}
          </>
        ) : (
          <div className="mt-2 space-y-1.5" ref={listRef}>
            {routines.map((routine) => (
              <RoutineCard
                key={routine.id}
                routine={routine}
                busy={busyRoutineId === routine.id}
                onOpen={() => {
                  deletedFocusTarget.current = undefined;
                  setOpenRoutineId(routine.id);
                }}
                {...(actions.onSetEnabled ? { onSetEnabled: actions.onSetEnabled } : {})}
                {...(actions.onSetPaused ? { onSetPaused: actions.onSetPaused } : {})}
              />
            ))}
          </div>
        )}
        {creating && onCreate ? (
          <RoutineFormDialog
            title="New routine"
            submitLabel="Create routine"
            initialDraft={blankDraft(projectOptions)}
            botName={botName}
            projectOptions={projectOptions}
            delegateOptions={delegateOptions}
            mailboxes={mailboxes}
            onOpenEmailSettings={onOpenEmailSettings}
            onSubmit={onCreate}
            onClose={() => setCreating(false)}
          />
        ) : null}
        {editorRoutine ? (
          <RoutineFormDialog
            title="Edit routine"
            submitLabel="Save changes"
            initialDraft={editDraft(editorRoutine)}
            botName={botName}
            projectOptions={projectOptions}
            delegateOptions={delegateOptions}
            mailboxes={mailboxes}
            onOpenEmailSettings={onOpenEmailSettings}
            {...(onUpdate ? { onSubmit: (draft) => onUpdate(editorRoutine.id, draft) } : {})}
            onClose={() => setEditorRoutine(null)}
          />
        ) : null}
        <AlertDialog
          open={deleteRoutine !== null}
          onOpenChange={(open) => !open && !deleteBusyRef.current && setDeleteRoutine(null)}
        >
          <AlertDialogPopup
            // Cancelling belongs back on the Delete control it came from. Deleting does
            // not: that control and its routine are both leaving, so the list effect
            // places focus on the survivor and this must not move it afterwards.
            finalFocus={() => deletedFocusTarget.current === undefined}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("Delete routine “{name}”?", { name: deleteRoutine?.name ?? "" })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t("This removes the schedule and its run history.")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" disabled={deleteBusy} />}>
                {t("Cancel")}
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={deleteBusy || !onDelete}
                onClick={() => {
                  if (!deleteRoutine || !onDelete || deleteBusyRef.current) return;
                  const id = deleteRoutine.id;
                  deleteBusyRef.current = true;
                  setDeleteBusy(true);
                  setDeleteError(false);
                  void Promise.resolve()
                    .then(() => onDelete(id))
                    .then(() => {
                      deletedFocusTarget.current = focusTargetAfterRoutineDelete(
                        routines.map((item) => item.id),
                        id,
                      );
                      setDeletingRoutineId(id);
                      setDeleteRoutine(null);
                    })
                    .catch(() => setDeleteError(true))
                    .finally(() => {
                      deleteBusyRef.current = false;
                      setDeleteBusy(false);
                    });
                }}
              >
                {deleteBusy ? t("Deleting…") : t("Delete")}
              </Button>
            </AlertDialogFooter>
            {deleteError ? (
              <p role="alert" className="text-sm text-destructive">
                {t("Could not delete routine")}. {t("Try again")}
              </p>
            ) : null}
          </AlertDialogPopup>
        </AlertDialog>
      </section>
    </>
  );
}
