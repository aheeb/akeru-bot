/**
 * A bot's routines inside the chat settings sheet: a list with an Active switch
 * on each row, a detail screen with the schedule, instruction, and recent runs,
 * and an editor for the name, instruction, and schedule. New routines start in
 * chat: New routine closes the sheet with the composer primed for the bot.
 *
 * @module features/threads/ThreadRoutinesScreen
 */
import {
  BOT_PROACTIVITY_LEVELS,
  boundedRunHistory,
  botCheckInsView,
  botRoutinesView,
  checkInOutcomeLabel,
  routineDateLabel,
  routineEmailTriggerLabel,
  routineIntervalLabel,
  routineIntervalSpan,
  routineLifecycleAction,
  routineOnceDateLabel,
  routineOnceInPast,
  routineRunTriggerLabel,
  routineStateNote,
  routineStatus,
  runStatusTone,
  runSummaryLine,
  type RoutineAdapterItem,
} from "@akeru/client-runtime/routines";
import type { AtomCommandResult } from "@akeru/client-runtime/state/runtime";
import {
  type EnvironmentId,
  ROUTINE_INTERVAL_MINUTES,
  type Routine,
  RoutineId,
  type RoutineMailboxId,
  routinePlusAddress,
  RoutineRunId,
  type RoutineSchedule,
  type RoutineWeekday,
  type ThreadId,
} from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { randomUUID } from "expo-crypto";
import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/AppText";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useMobileI18n } from "../../lib/i18n";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThemeColor } from "../../lib/useThemeColor";
import { useEnvironmentQuery } from "../../state/query";
import { routineEnvironment } from "../../state/routines";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentOperateAccess, usePreparedConnection } from "../../state/session";
import { environmentSnapshotAtom } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { setComposerDraftText } from "../../state/use-composer-drafts";
import {
  CheckInsForm,
  NATIVE_ROUTINE_FORMS,
  RoutineDetailForm,
  RoutineEditForm,
  RoutineListForm,
  RoutineMessageView,
} from "../routines/RoutineForms";
import type {
  CheckInRecentRow,
  CheckInsSectionModel,
  RoutineTriggerSection,
} from "../routines/RoutineForms.types";
import { RoutineTimePicker } from "../routines/RoutineTimePicker";
import { dateForRoutineTime, normalizeRoutineDate } from "../routines/routineTime";
import {
  type ParkedRoutineSchedule,
  parkRoutineSchedule,
  routineEmailMailboxReady,
  routineMailboxName,
  routineScheduleForKind,
  routineScheduleForSave,
  routineScheduleTime,
  routineWebhookUrl,
  withRoutineEmailRule,
} from "../routines/routineTriggers";
import { NativeHeaderToolbar } from "../../native/StackHeader";
import { useThreadSettingsPickerPresentation } from "./threadSettingsPresentation";

export type RoutineRouteParams = {
  readonly ThreadSettingsRoutines: {
    readonly environmentId: EnvironmentId;
    readonly botId: string;
    readonly botName?: string;
    /** The bot's chat, so New routine can prime its composer. */
    readonly threadId?: ThreadId;
    /** Opens the bot's follow-ups and check-ins instead of its routines. */
    readonly view?: "check-ins";
  };
  readonly ThreadSettingsRoutineDetail: {
    readonly environmentId: EnvironmentId;
    readonly botId: string;
    readonly routineId: string;
    readonly botName?: string;
    readonly threadId?: ThreadId;
  };
  readonly ThreadSettingsRoutineEdit: {
    readonly environmentId: EnvironmentId;
    readonly routineId: string;
  };
};

type RoutineNavigation = NativeStackNavigationProp<RoutineRouteParams>;
type Translate = ReturnType<typeof useMobileI18n>["t"];

/** Composer text for a new routine. It becomes the user's message, so it stays in English. */
const NEW_ROUTINE_PROMPT = "Set up a routine to ";
const editRoutinePrompt = (name: string) => `Edit your routine “${name}”: `;

/** The interval gaps the phone offers; the bot can set any gap the schedule allows. */
const MOBILE_INTERVAL_CHOICES = [15, 30, 60, 120, 180, 240, 360, 720] as const;

const WEEKDAYS: ReadonlyArray<RoutineWeekday> = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];

const TONE_TEXT_CLASS = {
  success: "text-success",
  error: "text-danger-foreground",
  warning: "text-warning",
  info: "text-foreground",
  secondary: "text-foreground-muted",
} as const;

const TONE_DOT_CLASS = {
  success: "bg-emerald-500",
  error: "bg-red-500",
  warning: "bg-amber-500",
  info: "bg-sky-500",
  secondary: "bg-icon-subtle",
} as const;

function weekdayLabel(day: RoutineWeekday, t: Translate, short = false) {
  const labels: Record<RoutineWeekday, [string, string]> = {
    monday: [t("Monday"), t("Mon")],
    tuesday: [t("Tuesday"), t("Tue")],
    wednesday: [t("Wednesday"), t("Wed")],
    thursday: [t("Thursday"), t("Thu")],
    friday: [t("Friday"), t("Fri")],
    saturday: [t("Saturday"), t("Sat")],
    sunday: [t("Sunday"), t("Sun")],
  };
  return labels[day][short ? 1 : 0];
}

/**
 * "Every day at 9:00 AM", "Weekdays at 9:00 AM", "Mon, Thu at 9:00 AM",
 * "Once October 19 at 9:00 AM", "Every 2 hours, 8:00 AM – 10:00 PM", or what
 * starts a trigger routine, such as "When a webhook is called".
 */
function useScheduleSentence() {
  const { t, formatDate } = useMobileI18n();
  const clock = (value: string) =>
    formatDate(dateForRoutineTime(value).getTime(), { hour: "numeric", minute: "2-digit" });
  return (schedule: RoutineSchedule) => {
    if (schedule.kind === "webhook") return t("When a webhook is called");
    if (schedule.kind === "email") return routineEmailTriggerLabel(schedule.match, t);
    const time = clock(schedule.time);
    switch (schedule.kind) {
      case "once": {
        const date = routineOnceDateLabel(schedule.date, formatDate);
        return t("Once {date} at {time}", { date, time });
      }
      case "daily":
        return t("Every day at {time}", { time });
      case "weekdays":
        return t("Weekdays at {time}", { time });
      case "interval": {
        const interval = routineIntervalLabel(schedule.everyMinutes, t);
        return schedule.until
          ? t("{interval}, {time} – {until}", { interval, time, until: clock(schedule.until) })
          : t("{interval} from {time}", { interval, time });
      }
      case "weekly": {
        const days = WEEKDAYS.filter((day) => schedule.weekdays.includes(day));
        const day = weekdayLabel(days[0]!, t);
        const label =
          days.length === 1
            ? t("Every {day}", { day })
            : days.map((entry) => weekdayLabel(entry, t, true)).join(", ");
        return t("{days} at {time}", { days: label, time });
      }
    }
  };
}

function useRoutineData(environmentId: EnvironmentId, botId: string) {
  const snapshot = useAtomValue(environmentSnapshotAtom(environmentId));
  const view = useMemo(() => botRoutinesView(snapshot, botId), [snapshot, botId]);
  return { snapshot, view };
}

/** Runs one routine command at a time and reports a translated failure. */
function useRoutineCommandRunner() {
  const [busy, setBusy] = useState(false);
  const run = async (
    action: () => Promise<AtomCommandResult<unknown, unknown>>,
    failureTitle: string,
  ) => {
    if (busy) return false;
    setBusy(true);
    try {
      const result = await action();
      if (result._tag === "Failure") {
        // Server errors can be technical English, so the alert shows only translated copy.
        Alert.alert(failureTitle);
        return false;
      }
      return true;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/**
 * The webhook URL, or the watched mailbox and rules, of a trigger routine; null
 * for a clock schedule. It loads the webhook or mailbox only for that kind.
 */
function useRoutineTriggerSection(
  environmentId: EnvironmentId,
  routineId: string,
  schedule: RoutineSchedule | undefined,
): RoutineTriggerSection | null {
  const { t } = useMobileI18n();
  const webhook = useEnvironmentQuery(
    schedule?.kind === "webhook"
      ? serverEnvironment.routineWebhook({
          environmentId,
          input: { routineId: RoutineId.make(routineId) },
        })
      : null,
  );
  const mailboxes = useEnvironmentQuery(
    schedule?.kind === "email"
      ? serverEnvironment.routineMailboxes({ environmentId, input: {} })
      : null,
  );
  const connection = usePreparedConnection(environmentId);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  if (schedule?.kind === "webhook") {
    const url = webhook.data
      ? routineWebhookUrl(
          webhook.data,
          connection._tag === "Some" ? connection.value.httpBaseUrl : null,
        )
      : null;
    return {
      title: t("Webhook URL"),
      rows: [],
      link: {
        value: url,
        placeholder: webhook.error ? t("Could not load the webhook URL.") : t("Loading…"),
        copyLabel: copied ? t("Copied") : t("Copy"),
        onCopy: () => {
          if (!url) return;
          copyTextWithHaptic(url, { target: "webhook URL" });
          setCopied(true);
        },
      },
      footer: !webhook.data
        ? null
        : webhook.data.publicOrigin
          ? t("Anyone with this URL can start this routine.")
          : t(
              "Reachable on your tailnet or local network. Set up a public origin or tunnel to call it from the internet.",
            ),
    };
  }
  if (schedule?.kind === "email") {
    const mailbox = mailboxes.data?.mailboxes.find((entry) => entry.id === schedule.mailboxId);
    return {
      title: t("Email"),
      rows: [
        {
          label: t("Mailbox"),
          value: mailbox
            ? routineMailboxName(mailbox)
            : mailboxes.data
              ? t("Mailbox removed")
              : mailboxes.error
                ? t("Could not load mailboxes.")
                : t("Loading…"),
        },
        { label: t("To"), value: schedule.match.to ?? t("Any address") },
        { label: t("From"), value: schedule.match.from ?? t("Anyone") },
        {
          label: t("Subject contains"),
          value: schedule.match.subjectContains ?? t("Any subject"),
        },
      ],
      link: null,
      footer: mailbox?.status === "error" ? (mailbox.statusMessage ?? t("Check failed")) : null,
    };
  }
  return null;
}

function GroupedSection(props: {
  readonly title?: string;
  readonly footer?: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      {props.title ? (
        <Text className="px-4 font-t3-medium text-[13px] uppercase tracking-[0.4px] text-foreground-muted">
          {props.title}
        </Text>
      ) : null}
      <View className="overflow-hidden rounded-[18px] bg-card">{props.children}</View>
      {props.footer ? (
        <Text className="px-4 text-[13px] leading-[18px] text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}

function SectionRow(props: {
  readonly label: string;
  readonly value?: string;
  readonly first?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <View
      className={cn(
        "min-h-12 flex-row items-center gap-3 px-4 py-2.5",
        !props.first && "border-t border-border-subtle",
      )}
    >
      <Text className="text-[16px]">{props.label}</Text>
      <View className="min-w-0 flex-1 items-end">
        {props.children ?? (
          <Text className="text-right text-[16px] text-foreground-muted" numberOfLines={2}>
            {props.value}
          </Text>
        )}
      </View>
    </View>
  );
}

function ActionRow(props: {
  readonly label: string;
  readonly symbol: React.ComponentProps<typeof SymbolView>["name"];
  readonly onPress: () => void;
  readonly first?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}) {
  const accent = String(useThemeColor("--color-foreground"));
  const danger = String(useThemeColor("--color-danger-foreground"));
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-12 flex-row items-center gap-3 px-4 py-3 active:bg-subtle",
        !props.first && "border-t border-border-subtle",
        props.disabled && "opacity-40",
      )}
    >
      <SymbolView name={props.symbol} size={17} tintColor={props.destructive ? danger : accent} />
      <Text className={cn("text-[16px]", props.destructive && "text-danger-foreground")}>
        {props.label}
      </Text>
    </Pressable>
  );
}

/**
 * Pause and resume for routine switches. The switch shows the requested state
 * until the routine catches up, and returns to the real state if the server
 * refuses, so it never flickers back between the tap and the update.
 */
function useRoutineActiveToggle(environmentId: EnvironmentId) {
  const { t } = useMobileI18n();
  const enable = useAtomCommand(routineEnvironment.enable, { reportFailure: false });
  const pause = useAtomCommand(routineEnvironment.pause, { reportFailure: false });
  const [requested, setRequested] = useState<Readonly<Record<string, boolean>>>({});
  const forget = (id: string) =>
    setRequested((current) => {
      const { [id]: _done, ...rest } = current;
      return rest;
    });
  const actual = (routine: RoutineAdapterItem) => routine.enabled && !routine.paused;
  const valueFor = (routine: RoutineAdapterItem) => {
    const wanted = requested[routine.id];
    return wanted === undefined || wanted === actual(routine) ? actual(routine) : wanted;
  };
  const toggle = (routine: RoutineAdapterItem, next: boolean) => {
    if (routineLifecycleAction(routine) === null) return;
    void Haptics.selectionAsync();
    setRequested((current) => ({ ...current, [routine.id]: next }));
    const routineId = RoutineId.make(routine.id);
    const createdAt = new Date().toISOString();
    void (
      next
        ? enable({ environmentId, input: { routineId, createdAt } })
        : pause({ environmentId, input: { routineId, reason: "Paused by the user.", createdAt } })
    ).then((result) => {
      if (result._tag !== "Failure") return;
      forget(routine.id);
      Alert.alert(next ? t("Could not resume routine") : t("Could not pause routine"));
    });
  };
  return { valueFor, toggle };
}

function RoutineActiveSwitch(props: {
  readonly routine: RoutineAdapterItem;
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
}) {
  const { t } = useMobileI18n();
  const { valueFor, toggle } = useRoutineActiveToggle(props.environmentId);
  return (
    <Switch
      accessibilityLabel={t("Active")}
      value={valueFor(props.routine)}
      disabled={props.disabled || routineLifecycleAction(props.routine) === null}
      onValueChange={(next) => toggle(props.routine, next)}
    />
  );
}

/**
 * The bot's follow-ups and check-ins as native rows: the next check-in, the
 * follow-ups it scheduled (swipe one to cancel it), and how recent runs went.
 * Null while the snapshot loads or when the bot is Off with nothing to show.
 */
function useCheckInsModel(input: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  /** The chat this sheet belongs to; a run that messaged it can be opened by closing the sheet. */
  readonly threadId: ThreadId | undefined;
  readonly onShowAll: (() => void) | null;
}) {
  const i18n = useMobileI18n();
  const { t } = i18n;
  const presentation = useThreadSettingsPickerPresentation();
  const snapshot = useAtomValue(environmentSnapshotAtom(input.environmentId));
  const view = useMemo(() => botCheckInsView(snapshot, input.botId), [snapshot, input.botId]);
  const remove = useAtomCommand(routineEnvironment.delete, { reportFailure: false });
  const [canceling, setCanceling] = useState<ReadonlySet<string>>(() => new Set());
  if (view.kind !== "ready") return null;
  if (view.level === "off" && view.followUps.length === 0 && view.recent.length === 0) return null;

  const cancel = (routineId: string) => {
    if (canceling.has(routineId)) return;
    void Haptics.selectionAsync();
    setCanceling((current) => new Set(current).add(routineId));
    void remove({
      environmentId: input.environmentId,
      input: { routineId: RoutineId.make(routineId), createdAt: new Date().toISOString() },
    }).then((result) => {
      setCanceling((current) => {
        const next = new Set(current);
        next.delete(routineId);
        return next;
      });
      if (result._tag === "Failure") Alert.alert(t("Could not cancel follow-up"));
    });
  };
  const level =
    BOT_PROACTIVITY_LEVELS.find((entry) => entry.level === view.level) ?? BOT_PROACTIVITY_LEVELS[1];
  const nextCheckIn = view.nextCheckInAt ? routineDateLabel(view.nextCheckInAt, i18n) : null;
  const section: CheckInsSectionModel = {
    title: t("Check-ins"),
    status: nextCheckIn ? t("Next check-in: {when}", { when: nextCheckIn }) : t(level.description),
    followUps: view.followUps.map((followUp) => ({
      id: followUp.id,
      title: followUp.title,
      detail: [routineDateLabel(followUp.dueAt, i18n), followUp.chatTitle]
        .filter((part): part is string => Boolean(part))
        .join(" · "),
      note: followUp.note,
      canceling: canceling.has(followUp.id),
      onCancel: () => cancel(followUp.id),
    })),
    emptyFollowUps: view.level === "off" ? null : t("No follow-ups scheduled."),
    cancelLabel: t("Cancel"),
    openChatLabel: t("Open chat"),
    footer: view.followUps.length > 0 ? t("Swipe a follow-up to cancel it.") : null,
    showAll: input.onShowAll ? { label: t("Recent check-ins"), onPress: input.onShowAll } : null,
  };
  const recent: CheckInRecentRow[] = view.recent.map((run) => ({
    id: run.id,
    outcome: t(checkInOutcomeLabel(run.outcome)),
    tone:
      run.outcome === "messaged"
        ? "success"
        : run.outcome === "failed"
          ? "error"
          : run.outcome === "running"
            ? "info"
            : "secondary",
    time: routineDateLabel(run.at, i18n),
    summary: [run.kind === "check-in" ? t("Check-in") : run.title, run.summary]
      .filter((part): part is string => Boolean(part))
      .join(" · "),
    // The sheet sits over this chat, so closing it shows the message.
    onOpenChat:
      run.outcome === "messaged" && run.threadId === input.threadId ? presentation.onClose : null,
  }));
  return { section, recent };
}

/** One bot's routines, opened from the chat settings sheet. */
export function ThreadRoutinesScreen() {
  const route = useRoute<RouteProp<RoutineRouteParams, "ThreadSettingsRoutines">>();
  const navigation = useNavigation<RoutineNavigation>();
  const presentation = useThreadSettingsPickerPresentation();
  const insets = useSafeAreaInsets();
  const i18n = useMobileI18n();
  const { t } = i18n;
  const describeSchedule = useScheduleSentence();
  const { environmentId, botId, threadId } = route.params;
  const botName = route.params.botName ?? t("this bot");
  const { snapshot, view } = useRoutineData(environmentId, botId);
  const canOperate = useEnvironmentOperateAccess(environmentId) === "granted";
  const iconColor = String(useThemeColor("--color-foreground-secondary"));
  const chevronColor = String(useThemeColor("--color-chevron"));
  const primaryForeground = String(useThemeColor("--color-primary-foreground"));
  const activeToggle = useRoutineActiveToggle(environmentId);
  const showingCheckIns = route.params.view === "check-ins";
  const checkIns = useCheckInsModel({
    environmentId,
    botId,
    threadId,
    onShowAll: showingCheckIns
      ? null
      : () =>
          navigation.push("ThreadSettingsRoutines", {
            ...route.params,
            view: "check-ins",
          }),
  });

  useLayoutEffect(() => {
    if (showingCheckIns) navigation.setOptions({ title: t("Check-ins") });
  }, [navigation, showingCheckIns, t]);

  const startNewRoutine = () => {
    if (!threadId) return;
    setComposerDraftText(scopedThreadKey(environmentId, threadId), NEW_ROUTINE_PROMPT);
    presentation.onClose();
  };

  if (view.kind === "loading") {
    if (NATIVE_ROUTINE_FORMS) return <RoutineMessageView loading title={t("Loading routines")} />;
    return (
      <View className="flex-1 items-center justify-center bg-sheet">
        <ActivityIndicator accessibilityLabel={t("Loading routines")} />
      </View>
    );
  }

  const routinesById = new Map<string, Routine>(
    (snapshot?.routines ?? []).map((routine) => [routine.id, routine]),
  );
  const openDetail = (routine: RoutineAdapterItem) =>
    navigation.navigate("ThreadSettingsRoutineDetail", {
      environmentId,
      botId,
      routineId: routine.id,
      botName,
      ...(threadId ? { threadId } : {}),
    });
  const rowNote = (routine: RoutineAdapterItem) => {
    if (!routine.procedureApproved) return t("Needs your review");
    const when = routineDateLabel(routine.nextRunAt, i18n);
    return routine.enabled && !routine.paused && routine.nextRunAt
      ? t("Next: {when}", { when })
      : t(routineStatus(routine).label);
  };

  if (NATIVE_ROUTINE_FORMS && view.kind === "unavailable") {
    return (
      <RoutineMessageView
        systemImage="clock.badge.xmark"
        title={t("Routines unavailable")}
        description={t("Routines are not available on this computer.")}
      />
    );
  }

  if (NATIVE_ROUTINE_FORMS && view.kind === "ready" && showingCheckIns) {
    return (
      <CheckInsForm
        checkIns={
          checkIns?.section ?? {
            title: t("Check-ins"),
            status: t("No follow-ups and no check-ins."),
            followUps: [],
            emptyFollowUps: null,
            cancelLabel: t("Cancel"),
            openChatLabel: t("Open chat"),
            footer: null,
            showAll: null,
          }
        }
        recentTitle={t("Recent")}
        emptyRecent={t("No check-ins yet.")}
        recent={checkIns?.recent ?? []}
      />
    );
  }

  if (NATIVE_ROUTINE_FORMS && view.kind === "ready") {
    return (
      <RoutineListForm
        checkIns={checkIns?.section ?? null}
        newRoutine={
          threadId
            ? {
                title: t("New routine"),
                subtitle: t("Tell {botName} what to do and when", { botName }),
                onPress: startNewRoutine,
              }
            : null
        }
        sectionTitle={t("Routines")}
        empty={
          view.routines.length === 0
            ? {
                title: t("No routines yet"),
                body: t(
                  "Ask {botName} in chat, like “Every weekday at 9, summarize my new email.”",
                  { botName },
                ),
              }
            : null
        }
        rows={view.routines.map((routine) => {
          const raw = routinesById.get(routine.id);
          return {
            id: routine.id,
            name: routine.name,
            schedule: raw ? describeSchedule(raw.schedule) : "",
            note: rowNote(routine),
            active: routine.procedureApproved ? activeToggle.valueFor(routine) : null,
            toggleDisabled: !canOperate || routineLifecycleAction(routine) === null,
            onToggle: (next) => activeToggle.toggle(routine, next),
            onOpen: () => openDetail(routine),
          };
        })}
      />
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      contentContainerStyle={{ gap: 22, padding: 16, paddingBottom: insets.bottom + 24 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      {view.kind === "unavailable" ? (
        <GroupedSection>
          <Text className="p-4 text-[15px] text-foreground-muted">
            {t("Routines are not available on this computer.")}
          </Text>
        </GroupedSection>
      ) : (
        <>
          {threadId ? (
            <GroupedSection>
              <Pressable
                accessibilityRole="button"
                onPress={startNewRoutine}
                className="flex-row items-center gap-3 px-4 py-3.5 active:bg-subtle"
              >
                <View className="size-9 items-center justify-center rounded-full bg-primary">
                  <SymbolView
                    name="plus"
                    size={16}
                    weight="semibold"
                    tintColor={primaryForeground}
                  />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="font-t3-bold text-[16px]">{t("New routine")}</Text>
                  <Text className="text-[13px] text-foreground-muted" numberOfLines={1}>
                    {t("Tell {botName} what to do and when", { botName })}
                  </Text>
                </View>
              </Pressable>
            </GroupedSection>
          ) : null}

          {view.routines.length === 0 ? (
            <View className="items-center gap-2 px-6 pt-10">
              <View className="mb-1 size-14 items-center justify-center rounded-full bg-card">
                <SymbolView name="clock.arrow.circlepath" size={24} tintColor={iconColor} />
              </View>
              <Text className="font-t3-bold text-[17px]">{t("No routines yet")}</Text>
              <Text className="text-center text-[15px] leading-[21px] text-foreground-muted">
                {t("Ask {botName} in chat, like “Every weekday at 9, summarize my new email.”", {
                  botName,
                })}
              </Text>
            </View>
          ) : (
            <GroupedSection title={t("Routines")}>
              {view.routines.map((routine, index) => {
                const raw = routinesById.get(routine.id);
                const status = routineStatus(routine);
                const when = routineDateLabel(routine.nextRunAt, i18n);
                const note = routine.procedureApproved
                  ? routine.enabled && !routine.paused && routine.nextRunAt
                    ? t("Next: {when}", { when })
                    : t(status.label)
                  : t("Needs your review");
                const openDetail = () =>
                  navigation.navigate("ThreadSettingsRoutineDetail", {
                    environmentId,
                    botId,
                    routineId: routine.id,
                    botName,
                    ...(threadId ? { threadId } : {}),
                  });
                return (
                  <View
                    key={routine.id}
                    className={cn(
                      "flex-row items-center gap-3 pr-3",
                      index > 0 && "border-t border-border-subtle",
                    )}
                  >
                    {/* The switch sits beside the row's button so VoiceOver reaches both. */}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={routine.name}
                      accessibilityHint={t("Opens the routine")}
                      onPress={openDetail}
                      className="min-w-0 flex-1 gap-0.5 py-3 pl-4 active:opacity-60"
                    >
                      <Text className="font-t3-medium text-[16px]" numberOfLines={1}>
                        {routine.name}
                      </Text>
                      <Text className="text-[13px] text-foreground-muted" numberOfLines={1}>
                        {raw ? describeSchedule(raw.schedule) : ""}
                      </Text>
                      <View className="flex-row items-center gap-1.5">
                        <View
                          className={cn(
                            "size-1.5 rounded-full",
                            routine.procedureApproved
                              ? TONE_DOT_CLASS[status.variant]
                              : "bg-amber-500",
                          )}
                        />
                        <Text className="text-[13px] text-foreground-muted" numberOfLines={1}>
                          {note}
                        </Text>
                      </View>
                    </Pressable>
                    {routine.procedureApproved ? (
                      <View className="self-center">
                        <RoutineActiveSwitch
                          routine={routine}
                          environmentId={environmentId}
                          disabled={!canOperate}
                        />
                      </View>
                    ) : (
                      <Pressable accessibilityElementsHidden onPress={openDetail} hitSlop={8}>
                        <SymbolView name="chevron.right" size={13} tintColor={chevronColor} />
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </GroupedSection>
          )}
        </>
      )}
    </ScrollView>
  );
}

/** Schedule, instruction, recent runs, and every action for one routine. */
export function ThreadRoutineDetailScreen() {
  const route = useRoute<RouteProp<RoutineRouteParams, "ThreadSettingsRoutineDetail">>();
  const navigation = useNavigation<RoutineNavigation>();
  const presentation = useThreadSettingsPickerPresentation();
  const insets = useSafeAreaInsets();
  const i18n = useMobileI18n();
  const { t } = i18n;
  const describeSchedule = useScheduleSentence();
  const { environmentId, botId, routineId, threadId } = route.params;
  const botName = route.params.botName ?? t("this bot");
  const { snapshot, view } = useRoutineData(environmentId, botId);
  const canOperate = useEnvironmentOperateAccess(environmentId) === "granted";
  const approve = useAtomCommand(routineEnvironment.approve, { reportFailure: false });
  const runCommand = useAtomCommand(routineEnvironment.run, { reportFailure: false });
  const remove = useAtomCommand(routineEnvironment.delete, { reportFailure: false });
  const runner = useRoutineCommandRunner();
  const activeToggle = useRoutineActiveToggle(environmentId);
  const routine =
    view.kind === "ready" ? view.routines.find((item) => item.id === routineId) : undefined;
  const raw = snapshot?.routines?.find((item) => item.id === routineId);
  const trigger = useRoutineTriggerSection(environmentId, routineId, raw?.schedule);

  useLayoutEffect(() => {
    if (routine) navigation.setOptions({ title: routine.name });
  }, [navigation, routine]);

  if (!routine || !raw) {
    if (NATIVE_ROUTINE_FORMS) {
      return view.kind === "loading" ? (
        <RoutineMessageView loading title={t("Loading routines")} />
      ) : (
        <RoutineMessageView
          systemImage="trash"
          title={t("Routine deleted")}
          description={t("This routine was deleted.")}
        />
      );
    }
    return (
      <View className="flex-1 items-center justify-center bg-sheet">
        {view.kind === "loading" ? (
          <ActivityIndicator accessibilityLabel={t("Loading routines")} />
        ) : (
          <Text className="text-[15px] text-foreground-muted">
            {t("This routine was deleted.")}
          </Text>
        )}
      </View>
    );
  }

  const stateNote = routineStateNote(routine);
  const history = boundedRunHistory(routine.runHistory);
  // A trigger routine has no clock, so it shows what starts it instead of a next run.
  const whenRows = [
    trigger
      ? { label: t("Runs"), value: describeSchedule(raw.schedule) }
      : { label: t("Repeats"), value: describeSchedule(raw.schedule) },
    ...(trigger
      ? []
      : [
          {
            label: t("Next run"),
            value: routine.nextRunAt
              ? routineDateLabel(routine.nextRunAt, i18n)
              : t(routineStatus(routine).label),
          },
        ]),
    {
      label: t("Last run"),
      value: routine.lastRunAt ? routineDateLabel(routine.lastRunAt, i18n) : t("Never"),
    },
    ...(trigger ? [] : [{ label: t("Time zone"), value: raw.timezone }]),
  ];
  const disabled = runner.busy || !canOperate;
  const doneBy =
    routine.delegateToBotId === null
      ? null
      : (snapshot?.bots.find((bot) => bot.id === routine.delegateToBotId)?.name ??
        t("Unknown bot"));
  const typedRoutineId = RoutineId.make(routine.id);
  const startRun = (trigger: "manual" | "dry-run") =>
    void runner.run(
      () =>
        runCommand({
          environmentId,
          input: {
            routineId: typedRoutineId,
            runId: RoutineRunId.make(randomUUID()),
            trigger,
            createdAt: new Date().toISOString(),
          },
        }),
      trigger === "dry-run" ? t("Could not start dry run") : t("Could not start routine"),
    );
  const approveProcedure = () =>
    void runner.run(
      () =>
        approve({
          environmentId,
          input: {
            routineId: typedRoutineId,
            procedureVersion: raw.procedureVersion,
            createdAt: new Date().toISOString(),
          },
        }),
      t("Could not approve routine"),
    );
  const editRoutine = () =>
    navigation.navigate("ThreadSettingsRoutineEdit", { environmentId, routineId: routine.id });
  const askBotToChange = threadId
    ? () => {
        setComposerDraftText(
          scopedThreadKey(environmentId, threadId),
          editRoutinePrompt(routine.name),
        );
        presentation.onClose();
      }
    : null;
  const confirmDelete = () =>
    Alert.alert(
      t("Delete routine “{name}”?", { name: routine.name }),
      t("This removes the schedule and its run history."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Delete"),
          style: "destructive",
          onPress: () =>
            void runner
              .run(
                () =>
                  remove({
                    environmentId,
                    input: { routineId: typedRoutineId, createdAt: new Date().toISOString() },
                  }),
                t("Could not delete routine"),
              )
              .then((deleted) => {
                if (deleted) navigation.goBack();
              }),
        },
      ],
    );

  if (NATIVE_ROUTINE_FORMS) {
    return (
      <RoutineDetailForm
        active={
          routine.procedureApproved
            ? {
                label: t("Active"),
                value: activeToggle.valueFor(routine),
                disabled: !canOperate || routineLifecycleAction(routine) === null,
                onChange: (next) => activeToggle.toggle(routine, next),
                footer: stateNote ? t(stateNote) : null,
              }
            : null
        }
        review={
          routine.procedureApproved
            ? null
            : {
                title: t("Needs your review"),
                body: t(
                  "Check the instruction below. {botName} only runs it on schedule after you approve it.",
                  { botName },
                ),
                approveLabel: t("Approve"),
                disabled,
                onApprove: approveProcedure,
              }
        }
        whenTitle={t("When to run")}
        whenRows={[
          ...whenRows,
          ...(doneBy !== null ? [{ label: t("Done by"), value: doneBy }] : []),
        ]}
        trigger={trigger}
        instructionTitle={t("Instruction")}
        instruction={routine.prompt}
        runsTitle={t("Recent runs")}
        emptyRuns={t("No runs yet")}
        runs={history.map((run) => {
          const tone = runStatusTone(run.status);
          return {
            id: run.id,
            status: t(tone.label),
            tone: tone.variant,
            time: routineDateLabel(run.startedAt, i18n),
            summary: runSummaryLine(run, i18n),
            trigger: routineRunTriggerLabel(run.trigger, t),
          };
        })}
        actions={[
          {
            label: t("Run now"),
            systemImage: "play.fill",
            onPress: () => startRun("manual"),
            disabled: disabled || !routine.procedureApproved,
          },
          {
            label: t("Test run"),
            systemImage: "testtube.2",
            onPress: () => startRun("dry-run"),
            disabled,
          },
          { label: t("Edit"), systemImage: "pencil", onPress: editRoutine, disabled },
          ...(askBotToChange
            ? [
                {
                  label: t("Ask {botName} to change it", { botName }),
                  systemImage: "bubble.left" as const,
                  onPress: askBotToChange,
                },
              ]
            : []),
        ]}
        deleteAction={{
          label: t("Delete routine"),
          systemImage: "trash",
          onPress: confirmDelete,
          disabled,
          footer: t("Earlier run notes stay in the chat."),
        }}
      />
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      contentContainerStyle={{ gap: 22, padding: 16, paddingBottom: insets.bottom + 24 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      {routine.procedureApproved ? (
        <GroupedSection {...(stateNote ? { footer: t(stateNote) } : {})}>
          <SectionRow first label={t("Active")}>
            <View className="self-end">
              <RoutineActiveSwitch
                routine={routine}
                environmentId={environmentId}
                disabled={!canOperate}
              />
            </View>
          </SectionRow>
        </GroupedSection>
      ) : (
        <View className="gap-3 rounded-[18px] bg-card p-4">
          <View className="flex-row items-center gap-2">
            <View className="size-2 rounded-full bg-amber-500" />
            <Text className="font-t3-bold text-[15px]">{t("Needs your review")}</Text>
          </View>
          <Text className="text-[14px] leading-[20px] text-foreground-muted">
            {t(
              "Check the instruction below. {botName} only runs it on schedule after you approve it.",
              {
                botName,
              },
            )}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            onPress={approveProcedure}
            className="h-11 items-center justify-center rounded-full bg-primary active:opacity-70 disabled:opacity-40"
          >
            <Text className="font-t3-bold text-[15px] text-primary-foreground">{t("Approve")}</Text>
          </Pressable>
        </View>
      )}

      <GroupedSection title={t("When to run")}>
        {whenRows.map((row, index) => (
          <SectionRow key={row.label} first={index === 0} label={row.label} value={row.value} />
        ))}
        {doneBy !== null ? <SectionRow label={t("Done by")} value={doneBy} /> : null}
      </GroupedSection>

      {trigger ? (
        <GroupedSection
          title={trigger.title}
          {...(trigger.footer ? { footer: trigger.footer } : {})}
        >
          {trigger.rows.map((row, index) => (
            <SectionRow key={row.label} first={index === 0} label={row.label} value={row.value} />
          ))}
          {trigger.link ? (
            <>
              <Text
                className={cn(
                  "p-4 font-mono text-[13px] leading-[19px]",
                  !trigger.link.value && "text-foreground-muted",
                )}
                selectable
              >
                {trigger.link.value ?? trigger.link.placeholder}
              </Text>
              <ActionRow
                symbol="doc.on.doc"
                label={trigger.link.copyLabel}
                disabled={trigger.link.value === null}
                onPress={trigger.link.onCopy}
              />
            </>
          ) : null}
        </GroupedSection>
      ) : null}

      <GroupedSection title={t("Instruction")}>
        <Text className="p-4 text-[16px] leading-[22px]" selectable>
          {routine.prompt}
        </Text>
      </GroupedSection>

      <GroupedSection title={t("Recent runs")}>
        {history.length === 0 ? (
          <Text className="p-4 text-[15px] text-foreground-muted">{t("No runs yet")}</Text>
        ) : (
          history.map((run, index) => {
            const tone = runStatusTone(run.status);
            return (
              <View
                key={run.id}
                className={cn("gap-1 px-4 py-3", index > 0 && "border-t border-border-subtle")}
              >
                <View className="flex-row items-center gap-2">
                  <View className={cn("size-2 rounded-full", TONE_DOT_CLASS[tone.variant])} />
                  <Text className={cn("font-t3-medium text-[15px]", TONE_TEXT_CLASS[tone.variant])}>
                    {t(tone.label)}
                  </Text>
                  <Text className="ml-auto text-[13px] tabular-nums text-foreground-muted">
                    {routineDateLabel(run.startedAt, i18n)}
                  </Text>
                </View>
                {run.trigger ? (
                  <Text className="text-[13px] text-foreground-muted" numberOfLines={1}>
                    {routineRunTriggerLabel(run.trigger, t)}
                  </Text>
                ) : null}
                <Text
                  className="text-[14px] leading-[19px] text-foreground-secondary"
                  numberOfLines={3}
                >
                  {runSummaryLine(run, i18n)}
                </Text>
              </View>
            );
          })
        )}
      </GroupedSection>

      <GroupedSection>
        <ActionRow
          first
          symbol="play.fill"
          label={t("Run now")}
          disabled={disabled || !routine.procedureApproved}
          onPress={() => startRun("manual")}
        />
        <ActionRow
          symbol="testtube.2"
          label={t("Test run")}
          disabled={disabled}
          onPress={() => startRun("dry-run")}
        />
        <ActionRow symbol="pencil" label={t("Edit")} disabled={disabled} onPress={editRoutine} />
        {askBotToChange ? (
          <ActionRow
            symbol="bubble.left"
            label={t("Ask {botName} to change it", { botName })}
            onPress={askBotToChange}
          />
        ) : null}
      </GroupedSection>

      <GroupedSection footer={t("Earlier run notes stay in the chat.")}>
        <ActionRow
          first
          destructive
          symbol="trash"
          label={t("Delete routine")}
          disabled={disabled}
          onPress={confirmDelete}
        />
      </GroupedSection>
      {runner.busy ? <ActivityIndicator /> : null}
    </ScrollView>
  );
}

/** The routine definition with only the editable parts replaced. */
function editedDefinition(
  routine: Routine,
  edit: { readonly job: string; readonly procedure: string; readonly schedule: RoutineSchedule },
) {
  return {
    botId: routine.botId,
    targetThreadId: routine.targetThreadId,
    job: edit.job,
    procedure: edit.procedure,
    schedule: edit.schedule,
    timezone: routine.timezone,
    skillAssignmentIds: routine.skillAssignmentIds,
    connectorDependencies: routine.connectorDependencies,
    projectId: routine.projectId,
    sandbox: routine.sandbox,
    approvalPolicy: routine.approvalPolicy,
    delegateToBotId: routine.delegateToBotId,
  };
}

/**
 * Name, instruction, and schedule. Saving drafts the new procedure, approves it
 * because the user wrote it, and turns the schedule back on if it was active.
 */
export function ThreadRoutineEditScreen() {
  const route = useRoute<RouteProp<RoutineRouteParams, "ThreadSettingsRoutineEdit">>();
  const navigation = useNavigation<RoutineNavigation>();
  const insets = useSafeAreaInsets();
  const { t } = useMobileI18n();
  const { environmentId, routineId } = route.params;
  const snapshot = useAtomValue(environmentSnapshotAtom(environmentId));
  const routine = snapshot?.routines?.find((item) => item.id === routineId);
  const draft = useAtomCommand(routineEnvironment.draft, { reportFailure: false });
  const approve = useAtomCommand(routineEnvironment.approve, { reportFailure: false });
  const enable = useAtomCommand(routineEnvironment.enable, { reportFailure: false });
  const [job, setJob] = useState(routine?.job ?? "");
  const [procedure, setProcedure] = useState(routine?.procedure ?? "");
  const [schedule, setSchedule] = useState<RoutineSchedule>(
    routine?.schedule ?? { kind: "daily", time: "09:00" },
  );
  const [saving, setSaving] = useState(false);
  // The clock time and email setup survive a detour through another kind.
  const parked = useRef<ParkedRoutineSchedule>({
    time: (routine && routineScheduleTime(routine.schedule)) ?? "09:00",
    email: routine?.schedule.kind === "email" ? routine.schedule : null,
  });
  const mailboxesQuery = useEnvironmentQuery(
    serverEnvironment.routineMailboxes({ environmentId, input: {} }),
  );
  const mailboxes = mailboxesQuery.data?.mailboxes ?? null;
  const foreground = String(useThemeColor("--color-foreground"));
  const onceInPast =
    schedule.kind === "once" &&
    routineOnceInPast({ frequency: "once", date: schedule.date, time: schedule.time });
  const mailboxReady = routineEmailMailboxReady(
    schedule,
    mailboxes?.map((mailbox) => mailbox.id) ?? null,
  );
  const valid = job.trim().length > 0 && procedure.trim().length > 0 && !onceInPast && mailboxReady;

  const save = async () => {
    if (!routine || !valid || saving) return;
    setSaving(true);
    const nextVersion = routine.procedureVersion + 1;
    // A one-time routine that already ran comes back on with its new date.
    const wasActive =
      routine.enabled || (routine.schedule.kind === "once" && routine.lifecycle === "completed");
    const typedId = RoutineId.make(routine.id);
    const drafted = await draft({
      environmentId,
      input: {
        routineId: typedId,
        ...editedDefinition(routine, {
          job: job.trim(),
          procedure: procedure.trim(),
          schedule: routineScheduleForSave(schedule),
        }),
        expectedProcedureVersion: routine.procedureVersion,
        createdAt: new Date().toISOString(),
      },
    });
    const approved =
      drafted._tag !== "Failure" &&
      (await approve({
        environmentId,
        input: {
          routineId: typedId,
          procedureVersion: nextVersion,
          createdAt: new Date().toISOString(),
        },
      }));
    const enabled =
      approved && approved._tag !== "Failure" && wasActive
        ? await enable({
            environmentId,
            input: { routineId: typedId, createdAt: new Date().toISOString() },
          })
        : null;
    setSaving(false);
    if (
      drafted._tag === "Failure" ||
      !approved ||
      approved._tag === "Failure" ||
      enabled?._tag === "Failure"
    ) {
      Alert.alert(t("Could not save routine"));
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    navigation.goBack();
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      title: t("Edit routine"),
      // iOS puts Save in the native toolbar below; this text button is the fallback.
      headerRight: NATIVE_ROUTINE_FORMS
        ? undefined
        : () => (
            <Pressable
              accessibilityRole="button"
              disabled={!valid || saving}
              hitSlop={10}
              onPress={() => void save()}
              className="px-1 disabled:opacity-40"
            >
              {saving ? (
                <ActivityIndicator color={foreground} />
              ) : (
                <Text className="font-t3-bold text-[17px]">{t("Save")}</Text>
              )}
            </Pressable>
          ),
    });
    // `save` reads these values, so the header button is rebuilt when they change.
  }, [job, procedure, schedule, saving, valid]);

  const setUntil = (until: string | null) =>
    setSchedule((current) => {
      if (current.kind !== "interval") return current;
      const { until: _previous, ...rest } = current;
      return until === null ? rest : { ...rest, until };
    });

  if (!routine) {
    if (NATIVE_ROUTINE_FORMS) {
      return (
        <RoutineMessageView
          systemImage="trash"
          title={t("Routine deleted")}
          description={t("This routine was deleted.")}
        />
      );
    }
    return (
      <View className="flex-1 items-center justify-center bg-sheet">
        <Text className="text-[15px] text-foreground-muted">{t("This routine was deleted.")}</Text>
      </View>
    );
  }

  const weeklyDays = schedule.kind === "weekly" ? schedule.weekdays : [];
  const clockTime = routineScheduleTime(schedule);
  const setKind = (kind: RoutineSchedule["kind"]) => {
    if (kind === schedule.kind) return;
    void Haptics.selectionAsync();
    parked.current = parkRoutineSchedule(parked.current, schedule);
    setSchedule(routineScheduleForKind(schedule, kind, parked.current, mailboxes?.[0]?.id ?? null));
  };
  const setTime = (time: string) =>
    setSchedule((current) => ("time" in current ? { ...current, time } : current));
  const selectedMailbox =
    schedule.kind === "email"
      ? mailboxes?.find((mailbox) => mailbox.id === schedule.mailboxId)
      : undefined;
  const plusAddress = selectedMailbox ? routinePlusAddress(selectedMailbox.address) : null;
  const setEmailRule = (rule: "to" | "from" | "subjectContains", value: string) =>
    setSchedule((current) => withRoutineEmailRule(current, rule, value));
  const email =
    schedule.kind !== "email"
      ? null
      : {
          title: t("Email"),
          footer: mailboxReady
            ? t("Every rule you fill in must match. Leave a rule empty to accept any.")
            : t("Choose a mailbox to save this routine."),
          mailboxLabel: t("Mailbox"),
          mailboxId: schedule.mailboxId,
          mailboxes: [
            ...(mailboxes ?? []).map((mailbox) => ({
              value: mailbox.id,
              label: routineMailboxName(mailbox),
            })),
            ...(mailboxes && schedule.mailboxId && !selectedMailbox
              ? [{ value: schedule.mailboxId, label: t("Mailbox removed") }]
              : []),
          ],
          onChangeMailbox: (mailboxId: string) =>
            setSchedule((current) =>
              current.kind === "email"
                ? { ...current, mailboxId: mailboxId as RoutineMailboxId }
                : current,
            ),
          emptyNote: !mailboxes
            ? mailboxesQuery.error
              ? t("Could not load mailboxes.")
              : t("Loading…")
            : mailboxes.length === 0
              ? t("Connect a mailbox in Settings → Mailboxes first.")
              : null,
          rules: [
            {
              key: "to" as const,
              label: t("To"),
              value: schedule.match.to ?? "",
              placeholder: t("Any address"),
              onChange: (value: string) => setEmailRule("to", value),
            },
            {
              key: "from" as const,
              label: t("From"),
              value: schedule.match.from ?? "",
              placeholder: t("Anyone"),
              onChange: (value: string) => setEmailRule("from", value),
            },
            {
              key: "subjectContains" as const,
              label: t("Subject contains"),
              value: schedule.match.subjectContains ?? "",
              placeholder: t("Any subject"),
              onChange: (value: string) => setEmailRule("subjectContains", value),
            },
          ],
          suggestion:
            plusAddress && !schedule.match.to?.trim()
              ? {
                  label: t("Use {address}", { address: plusAddress }),
                  onPress: () => setEmailRule("to", plusAddress),
                }
              : null,
        };
  const toggleDay = (day: RoutineWeekday) => {
    void Haptics.selectionAsync();
    setSchedule((current) => {
      if (current.kind !== "weekly") return current;
      const has = current.weekdays.includes(day);
      const weekdays = has
        ? current.weekdays.filter((entry) => entry !== day)
        : [...current.weekdays, day];
      return weekdays.length === 0
        ? current
        : { ...current, weekdays: WEEKDAYS.filter((entry) => weekdays.includes(entry)) };
    });
  };

  if (NATIVE_ROUTINE_FORMS) {
    return (
      <>
        <NativeHeaderToolbar placement="right">
          <NativeHeaderToolbar.Button
            accessibilityLabel={t("Save")}
            disabled={!valid || saving}
            label={saving ? t("Saving…") : t("Save")}
            onPress={() => void save()}
          />
        </NativeHeaderToolbar>
        <RoutineEditForm
          labels={{
            name: t("Name"),
            namePlaceholder: t("Morning briefing"),
            instruction: t("Instruction"),
            instructionFooter: t("What each run should do. Put the timing in the schedule below."),
            whenToRun: t("When to run"),
            runs: t("Runs"),
            every: t("Every"),
            time: t("Time"),
            startingAt: t("Starting at"),
            timezone: t("Time zone"),
            days: t("Days"),
            date: t("Date"),
            onlyBetween: t("Only between"),
            until: t("Until"),
            pastDate: t("Choose a date and time in the future."),
          }}
          job={job}
          onChangeJob={setJob}
          procedure={procedure}
          onChangeProcedure={setProcedure}
          kind={schedule.kind}
          kindOptions={[
            { value: "once", label: t("Once") },
            { value: "daily", label: t("Every day") },
            { value: "weekdays", label: t("Weekdays") },
            { value: "weekly", label: t("Weekly") },
            { value: "interval", label: t("Interval") },
            { value: "webhook", label: t("When a webhook is called") },
            { value: "email", label: t("When an email arrives") },
          ]}
          onChangeKind={setKind}
          weekdays={WEEKDAYS.map((value) => {
            const day = weekdayLabel(value, t);
            return {
              value,
              label: t("Every {day}", { day }),
              selected: weeklyDays.includes(value),
            };
          })}
          onToggleDay={(day) => toggleDay(day as RoutineWeekday)}
          everyMinutes={schedule.kind === "interval" ? schedule.everyMinutes : null}
          intervalOptions={ROUTINE_INTERVAL_MINUTES.map((minutes) => ({
            value: minutes,
            label: routineIntervalSpan(minutes, t),
          }))}
          onChangeEvery={(minutes) =>
            setSchedule((current) =>
              current.kind === "interval" ? { ...current, everyMinutes: minutes } : current,
            )
          }
          time={clockTime}
          onChangeTime={setTime}
          date={schedule.kind === "once" ? schedule.date : null}
          onChangeDate={(date) =>
            setSchedule((current) => (current.kind === "once" ? { ...current, date } : current))
          }
          onceInPast={onceInPast}
          until={schedule.kind === "interval" ? (schedule.until ?? null) : null}
          onChangeUntil={setUntil}
          timezone={routine.timezone}
          email={email}
        />
      </>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{ gap: 22, padding: 16, paddingBottom: insets.bottom + 24 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <GroupedSection title={t("Name")}>
        <TextInput
          accessibilityLabel={t("Name")}
          value={job}
          onChangeText={setJob}
          placeholder={t("Morning briefing")}
          className="rounded-none border-0 bg-transparent px-4 text-[16px]"
        />
      </GroupedSection>

      <GroupedSection
        title={t("Instruction")}
        footer={t("What each run should do. Put the timing in the schedule below.")}
      >
        <TextInput
          accessibilityLabel={t("Instruction")}
          value={procedure}
          onChangeText={setProcedure}
          multiline
          scrollEnabled={false}
          textAlignVertical="top"
          className="min-h-[132px] rounded-none border-0 bg-transparent px-4 py-3 text-[16px] leading-[22px]"
        />
      </GroupedSection>

      <GroupedSection title={t("When to run")}>
        <View className="flex-row gap-1 p-1.5">
          {(["once", "daily", "weekdays", "weekly", "interval"] as const).map((kind) => (
            <Pressable
              key={kind}
              accessibilityRole="button"
              accessibilityState={{ selected: schedule.kind === kind }}
              onPress={() => setKind(kind)}
              className={cn(
                "h-9 flex-1 items-center justify-center rounded-[12px]",
                schedule.kind === kind ? "bg-primary" : "bg-transparent active:bg-subtle",
              )}
            >
              <Text
                className={cn(
                  "font-t3-medium text-[14px]",
                  schedule.kind === kind ? "text-primary-foreground" : "text-foreground",
                )}
              >
                {kind === "once"
                  ? t("Once")
                  : kind === "daily"
                    ? t("Every day")
                    : kind === "weekdays"
                      ? t("Weekdays")
                      : kind === "weekly"
                        ? t("Weekly")
                        : t("Interval")}
              </Text>
            </Pressable>
          ))}
        </View>
        {schedule.kind === "weekly" ? (
          <View className="flex-row justify-between border-t border-border-subtle px-3 py-3">
            {WEEKDAYS.map((day) => {
              const selected = weeklyDays.includes(day);
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={weekdayLabel(day, t)}
                  accessibilityState={{ selected }}
                  onPress={() => toggleDay(day)}
                  className={cn(
                    "size-10 items-center justify-center rounded-full",
                    selected ? "bg-primary" : "bg-subtle-strong",
                  )}
                >
                  <Text
                    className={cn(
                      "font-t3-medium text-[13px]",
                      selected ? "text-primary-foreground" : "text-foreground",
                    )}
                  >
                    {weekdayLabel(day, t, true).slice(0, 2)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {schedule.kind === "interval" ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="border-t border-border-subtle"
            contentContainerStyle={{
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 12,
            }}
            ref={(view) => {
              // Bring the chosen gap into view when the editor opens on a long one.
              const index = MOBILE_INTERVAL_CHOICES.findIndex(
                (minutes) => schedule.kind === "interval" && minutes === schedule.everyMinutes,
              );
              if (view && index > 3) view.scrollTo({ x: (index - 3) * 64, animated: false });
            }}
          >
            <Text className="pr-1 text-[15px] text-foreground-muted">{t("Every")}</Text>
            {MOBILE_INTERVAL_CHOICES.map((minutes) => {
              const selected = schedule.everyMinutes === minutes;
              return (
                <Pressable
                  key={minutes}
                  accessibilityRole="button"
                  accessibilityLabel={routineIntervalLabel(minutes, t)}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSchedule((current) =>
                      current.kind === "interval" ? { ...current, everyMinutes: minutes } : current,
                    );
                  }}
                  className={cn(
                    "h-9 items-center justify-center rounded-full px-3.5",
                    selected ? "bg-primary" : "bg-subtle-strong",
                  )}
                >
                  <Text
                    className={cn(
                      "font-t3-medium text-[14px]",
                      selected ? "text-primary-foreground" : "text-foreground",
                    )}
                  >
                    {minutes < 60
                      ? t("{count} min", { count: minutes })
                      : t("{count} h", { count: minutes / 60 })}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {schedule.kind === "once" ? (
          <SectionRow label={t("Date")}>
            <TextInput
              accessibilityLabel={t("Date")}
              defaultValue={schedule.date}
              placeholder="2026-10-19"
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              className="min-h-0 w-[120px] rounded-xl px-2 py-1.5 text-center text-base tabular-nums"
              onEndEditing={(event) => {
                const date = normalizeRoutineDate(event.nativeEvent.text);
                if (date)
                  setSchedule((current) =>
                    current.kind === "once" ? { ...current, date } : current,
                  );
              }}
            />
          </SectionRow>
        ) : null}
        {clockTime !== null ? (
          <SectionRow label={schedule.kind === "interval" ? t("Starting at") : t("Time")}>
            <RoutineTimePicker
              accessibilityLabel={t("Time")}
              value={clockTime}
              onChange={setTime}
            />
          </SectionRow>
        ) : null}
        {schedule.kind === "interval" ? (
          <SectionRow label={t("Only between")}>
            <Switch
              accessibilityLabel={t("Only between")}
              value={schedule.until !== undefined}
              onValueChange={(on) => setUntil(on ? "22:00" : null)}
            />
          </SectionRow>
        ) : null}
        {schedule.kind === "interval" && schedule.until !== undefined ? (
          <SectionRow label={t("Until")}>
            <RoutineTimePicker
              accessibilityLabel={t("Until")}
              value={schedule.until}
              onChange={(until) => setUntil(until)}
            />
          </SectionRow>
        ) : null}
        {clockTime !== null ? <SectionRow label={t("Time zone")} value={routine.timezone} /> : null}
      </GroupedSection>
      {onceInPast ? (
        <Text className="px-4 text-[13px] leading-[18px] text-danger-foreground">
          {t("Choose a date and time in the future.")}
        </Text>
      ) : null}
    </ScrollView>
  );
}
