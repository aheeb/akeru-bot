import {
  absoluteRunTime,
  BOT_PROACTIVITY_LEVELS,
  checkInOutcomeLabel,
  relativeRunTime,
  type BotCheckInOutcome,
  type BotCheckInRunItem,
  type BotCheckInsView,
  type BotFollowUpItem,
} from "@akeru/client-runtime/routines";
import { BellRingIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { useI18n } from "../../i18n";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useRoutineI18n } from "./routineI18n";

export interface CheckInsSectionProps {
  readonly view: BotCheckInsView;
  /** The follow-up being canceled, so its button waits. */
  readonly busyFollowUpId?: string | null;
  readonly onCancelFollowUp?: (routineId: string) => void;
  /** Opens the chat a run posted to. */
  readonly onOpenChat?: (threadId: string) => void;
  /** Opens the bot's settings, where the Proactive level changes. */
  readonly onOpenSettings?: () => void;
}

const OUTCOME_DOT: Record<BotCheckInOutcome, string> = {
  messaged: "bg-success",
  quiet: "bg-muted-foreground/50",
  failed: "bg-destructive",
  running: "bg-info",
};

/** A relative time that keeps its exact instant one hover away. */
function When({ value, className }: { readonly value: string; readonly className?: string }) {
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

function FollowUpRow({
  followUp,
  busy,
  onCancel,
}: {
  readonly followUp: BotFollowUpItem;
  readonly busy: boolean;
  readonly onCancel?: (routineId: string) => void;
}) {
  const { t } = useI18n();
  return (
    <li className="flex items-start gap-2 rounded-lg border border-border px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{followUp.title}</p>
        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{followUp.note}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {followUp.dueAt ? <When value={followUp.dueAt} className="text-foreground" /> : null}
          {followUp.dueAt && followUp.chatTitle ? " · " : null}
          {followUp.chatTitle}
        </p>
      </div>
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !onCancel}
        aria-label={t("Cancel follow-up “{title}”", { title: followUp.title })}
        onClick={() => onCancel?.(followUp.id)}
      >
        {busy ? t("Canceling…") : t("Cancel")}
      </Button>
    </li>
  );
}

function RecentRow({
  run,
  onOpenChat,
}: {
  readonly run: BotCheckInRunItem;
  readonly onOpenChat?: (threadId: string) => void;
}) {
  const { t } = useI18n();
  const detail = run.summary?.split("\n").find((part) => part.trim().length > 0) ?? null;
  const subject = run.kind === "check-in" ? t("Check-in") : run.title;
  const line = detail ? `${subject} · ${detail}` : subject;
  return (
    <li className="flex items-baseline gap-2 text-xs">
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${OUTCOME_DOT[run.outcome]}`} />
      <When value={run.at} className="shrink-0 tabular-nums text-muted-foreground" />
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="min-w-0 flex-1 truncate">
              <span className={run.outcome === "failed" ? "text-destructive" : ""}>
                {t(checkInOutcomeLabel(run.outcome))}
              </span>
              <span className="text-muted-foreground">{` · ${line}`}</span>
            </span>
          }
        />
        <TooltipPopup side="top" className="max-w-80">
          {run.summary ?? line}
        </TooltipPopup>
      </Tooltip>
      {run.outcome === "messaged" && onOpenChat ? (
        <button
          type="button"
          className="shrink-0 rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onOpenChat(run.threadId)}
        >
          {t("Open chat")}
        </button>
      ) : null}
    </li>
  );
}

/**
 * The bot's follow-ups and check-ins, above its routines: whether it may reach
 * out, the follow-ups it scheduled (each one cancelable), and how recent runs
 * went, including the ones that ended with nothing to report.
 */
export function CheckInsSection({
  view,
  busyFollowUpId = null,
  onCancelFollowUp,
  onOpenChat,
  onOpenSettings,
}: CheckInsSectionProps) {
  const { t, plural } = useI18n();
  const [recentOpen, setRecentOpen] = useState(false);
  if (view.kind !== "ready") return null;
  const level = BOT_PROACTIVITY_LEVELS.find((entry) => entry.level === view.level);

  return (
    <section className="mt-6" data-bot-check-ins="">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t("Check-ins")}</h3>
        {onOpenSettings ? (
          <Button
            variant="ghost-muted"
            size="xs"
            type="button"
            aria-label={t("Change proactivity")}
            onClick={onOpenSettings}
          >
            {t("Proactive: {level}", { level: level ? t(level.label) : view.level })}
          </Button>
        ) : null}
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        <BellRingIcon aria-hidden className="size-3.5 shrink-0" />
        {view.nextCheckInAt ? (
          <span>
            {t("Next check-in")} <When value={view.nextCheckInAt} className="text-foreground" />
          </span>
        ) : (
          <span>{level ? t(level.description) : null}</span>
        )}
      </p>

      {view.followUps.length > 0 ? (
        <ul className="mt-2 space-y-1.5" aria-label={t("Follow-ups")}>
          {view.followUps.map((followUp) => (
            <FollowUpRow
              key={followUp.id}
              followUp={followUp}
              busy={busyFollowUpId === followUp.id}
              {...(onCancelFollowUp ? { onCancel: onCancelFollowUp } : {})}
            />
          ))}
        </ul>
      ) : view.level !== "off" ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("No follow-ups scheduled.")}</p>
      ) : null}

      {view.recent.length > 0 ? (
        <div className="mt-2">
          <button
            type="button"
            aria-expanded={recentOpen}
            onClick={() => setRecentOpen((open) => !open)}
            className="flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronDownIcon
              aria-hidden
              className={`size-3 transition-transform ${recentOpen ? "" : "-rotate-90"}`}
            />
            {plural(view.recent.length, {
              one: "{count} recent run",
              other: "{count} recent runs",
            })}
          </button>
          {recentOpen ? (
            <ul className="mt-1.5 space-y-1">
              {view.recent.map((run) => (
                <RecentRow key={run.id} run={run} {...(onOpenChat ? { onOpenChat } : {})} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
