import { withoutErrorStack } from "@akeru/shared/errorText";
import {
  isQuietRoutine,
  type Routine,
  type RoutineReceiptSource,
  type RoutineRun,
  type ThreadId,
} from "@akeru/contracts";

import { createTranslator } from "./i18n/index.ts";
import { routineRunTriggerLabel } from "./routines.ts";

/** A routine note in a bot's chat: created, running, started by an event, failed, or canceled. */
export interface RoutineReceipt {
  readonly id: string;
  readonly createdAt: string;
  readonly text: string;
  readonly tone: "info" | "success" | "error";
  readonly archived?: true;
}

export type ReceiptTranslator = Pick<ReturnType<typeof createTranslator>, "t">;

export function mergeRoutineRunHistory(
  history: ReadonlyArray<RoutineRun>,
  recent: ReadonlyArray<RoutineRun>,
): RoutineRun[] {
  return [...new Map([...history, ...recent].map((run) => [run.id, run])).values()];
}

const englishTranslator: ReceiptTranslator = createTranslator("en");

/**
 * Routine and run text stay as written; only the sentence around them is translated.
 * Follow-ups and check-ins leave no notes: they run quietly, and a message the bot
 * chose to send is the only trace they leave in the chat.
 */
export function deriveRoutineReceipts(
  threadId: ThreadId,
  routines: ReadonlyArray<Routine | RoutineReceiptSource>,
  runs: ReadonlyArray<RoutineRun>,
  { t }: ReceiptTranslator = englishTranslator,
): RoutineReceipt[] {
  const withDetail = (summary: string, detail: string | undefined) => {
    const trimmed = detail?.trim();
    return trimmed ? t("{summary}: {detail}", { summary, detail: trimmed }) : summary;
  };
  const threadRoutines = routines.filter(
    (routine) =>
      routine.targetThreadId === threadId && !("origin" in routine && isQuietRoutine(routine)),
  );
  const byRoutineId = new Map(threadRoutines.map((routine) => [routine.id, routine]));
  const receipts: RoutineReceipt[] = [];

  for (const routine of threadRoutines) {
    const archived = !("deletedAt" in routine) || routine.deletedAt !== null;
    receipts.push({
      id: `routine-created:${routine.id}`,
      createdAt: routine.createdAt,
      text: t("Routine “{name}” was created", { name: routine.job }),
      tone: "info",
      ...(archived ? { archived: true } : {}),
    });
  }

  for (const run of runs) {
    const routine = byRoutineId.get(run.routineId);
    if (!routine) continue;
    const archived = !("deletedAt" in routine) || routine.deletedAt !== null;
    // A run that finished speaks for itself through the bot's reply, so its
    // start shows only while it is still going, or when an event started it.
    const triggered = run.trigger === "webhook" || run.trigger === "email";
    const settled = run.status === "completed";
    if (run.startedAt !== null && (!settled || triggered)) {
      receipts.push({
        id: `routine-run-started:${run.id}`,
        createdAt: run.startedAt,
        text: withDetail(
          t("“{name}” started a run", { name: routine.job }),
          run.trigger === "webhook" || run.trigger === "email"
            ? (routineRunTriggerLabel({ kind: run.trigger, event: run.event }, t) ?? undefined)
            : undefined,
        ),
        tone: "info",
        ...(archived ? { archived: true } : {}),
      });
    }
    switch (run.status) {
      case "queued":
      case "waiting-for-approval":
        // Not started yet; the panel shows pending runs, the chat waits for real work.
        break;
      case "running":
        break;
      case "canceled":
        receipts.push({
          id: `routine-run-finished:${run.id}`,
          createdAt: run.completedAt ?? run.updatedAt,
          text: t("“{name}” was canceled", { name: routine.job }),
          tone: "info",
          ...(archived ? { archived: true } : {}),
        });
        break;
      case "failed":
      case "blocked":
        if (run.failure?.interrupted) {
          receipts.push({
            id: `routine-run-finished:${run.id}`,
            createdAt: run.completedAt ?? run.updatedAt,
            text:
              run.trigger === "scheduled" || run.trigger === "missed"
                ? t("“{name}” was interrupted by a restart and runs again at its next time", {
                    name: routine.job,
                  })
                : t("“{name}” was interrupted by a restart", { name: routine.job }),
            tone: "info",
            ...(archived ? { archived: true } : {}),
          });
          break;
        }
        receipts.push({
          id: `routine-run-finished:${run.id}`,
          createdAt: run.completedAt ?? run.updatedAt,
          text: withDetail(
            t("“{name}” failed", { name: routine.job }),
            run.failure ? withoutErrorStack(run.failure.message) : undefined,
          ),
          tone: "error",
          ...(archived ? { archived: true } : {}),
        });
        break;
      case "completed":
        // The bot's reply is the result; a second line repeating it is noise.
        break;
    }
  }

  // .sort() on a copy, not .toSorted(): Hermes lacks ES2023 change-by-copy.
  return [...receipts].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
  );
}

/**
 * A receipt's text for a label that appends its own sentence break, such as
 * "{text}. Open Routines", so text that already ends a sentence is not doubled.
 */
export function routineReceiptLabelText(text: string): string {
  return text.trimEnd().replace(/[.!?。！？]+$/u, "");
}
