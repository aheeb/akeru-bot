import {
  type AkeruFollowUpInput,
  type BotId,
  botProactivity,
  CommandId,
  isQuietRunThreadId,
  MessageId,
  type OrchestrationThreadShell,
  QUIET_RUN_LIMITS,
  QUIET_RUN_THREAD_ID_PREFIX,
  quietRunMessageId,
  type Routine,
  RoutineId,
  type RoutineRunId,
  ThreadId,
} from "@akeru/contracts";
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionBotRepository } from "../persistence/Services/ProjectionBots.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { localDateTime } from "./QuietRunPrompt.ts";
import { RoutineRepository } from "./Repository.ts";
import { RoutineRepositoryLive } from "./RepositoryLive.ts";
import { onceScheduledAt } from "./schedule.ts";

/** The hidden thread a quiet run works in: a hash of the run id, so retries find it. */
export const quietRunThreadId = (runId: string): ThreadId =>
  ThreadId.make(
    `${QUIET_RUN_THREAD_ID_PREFIX}${NodeCrypto.createHash("sha256").update(runId).digest("hex").slice(0, 32)}`,
  );

/** True while a chat runs a turn or waits on the user, when a quiet run must not speak. */
export const isChatBusy = (
  thread: Pick<
    OrchestrationThreadShell,
    "latestTurn" | "session" | "hasPendingApprovals" | "hasPendingUserInput"
  >,
): boolean =>
  thread.latestTurn?.state === "running" ||
  thread.session?.status === "starting" ||
  thread.session?.status === "running" ||
  thread.hasPendingApprovals ||
  thread.hasPendingUserInput;

/** Follow-up lifecycles that still wait to run. */
const PENDING_LIFECYCLES = new Set<Routine["lifecycle"]>(["approved", "enabled", "running"]);
const DAY_MS = 24 * 60 * 60 * 1000;

export class QuietRunsError extends Schema.TaggedErrorClass<QuietRunsError>()("QuietRunsError", {
  message: Schema.String,
}) {}

const fail = (message: string) => new QuietRunsError({ message });

/** What a bot sees about one of its follow-ups. */
export interface FollowUpView {
  readonly followUpId: RoutineId;
  readonly title: string;
  readonly note: string;
  /** When it runs, as an ISO time, and the same in the follow-up's timezone. */
  readonly dueAt: string | null;
  readonly dueLocal: string | null;
  readonly chatId: ThreadId;
}

/** Where a quiet run's message or card goes, and the id it must use. */
export interface QuietSpeechClaim {
  readonly runId: RoutineRunId;
  readonly botId: BotId;
  readonly targetThreadId: ThreadId;
  readonly messageId: MessageId;
}

export interface QuietRunsShape {
  /** Whether this bot may schedule follow-ups: its proactivity is not off. */
  readonly followUpsAllowed: (botId: BotId) => Effect.Effect<boolean>;
  /**
   * Schedules a follow-up from a chat or from a quiet run's hidden thread. A
   * quiet run may schedule one, at least 15 minutes out, reporting back to the
   * chat the run belongs to.
   */
  readonly scheduleFollowUp: (input: {
    readonly threadId: ThreadId;
    readonly botId: BotId;
    readonly timezone: string | null;
    readonly request: Extract<AkeruFollowUpInput, { action: "schedule" }>;
  }) => Effect.Effect<FollowUpView, QuietRunsError>;
  readonly listFollowUps: (botId: BotId) => Effect.Effect<ReadonlyArray<FollowUpView>>;
  readonly cancelFollowUp: (
    botId: BotId,
    followUpId: RoutineId,
  ) => Effect.Effect<FollowUpView, QuietRunsError>;
  /**
   * Lets a quiet run post its one message or card to its chat. Refuses while
   * the chat is busy, after the run already posted that kind, or once the bot
   * reached its daily limit; the refusal says what to do instead.
   */
  readonly claimSpeech: (
    quietThreadId: ThreadId,
    kind: "message" | "card",
  ) => Effect.Effect<QuietSpeechClaim, QuietRunsError>;
  /** Posts a claimed quiet-run message as the bot, outside any turn. */
  readonly postMessage: (
    claim: QuietSpeechClaim,
    text: string,
  ) => Effect.Effect<void, QuietRunsError>;
}

export class QuietRuns extends Context.Service<QuietRuns, QuietRunsShape>()(
  "akeru-bot/routines/QuietRuns",
) {}

/** The once schedule `inMinutes` from now lands on, rounded up to the next minute. */
export const followUpSchedule = (
  request: Extract<AkeruFollowUpInput, { action: "schedule" }>,
  timezone: string,
  nowEpochMillis: number,
): { readonly kind: "once"; readonly date: string; readonly time: string } | null => {
  if (request.inMinutes !== undefined) {
    const due = Math.ceil((nowEpochMillis + request.inMinutes * 60_000) / 60_000) * 60_000;
    const local = localDateTime(due, timezone);
    return { kind: "once", date: local.date, time: local.time };
  }
  if (request.date !== undefined && request.time !== undefined) {
    return { kind: "once", date: request.date, time: request.time };
  }
  return null;
};

const isValidTimezone = (timezone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
};

const toView = (routine: Routine): FollowUpView => {
  const due = routine.nextRunAt;
  const local = due === null ? null : localDateTime(Date.parse(due), routine.timezone);
  return {
    followUpId: routine.id,
    title: routine.job,
    note: routine.procedure,
    dueAt: due,
    dueLocal: local === null ? null : `${local.date} ${local.time} (${routine.timezone})`,
    chatId: routine.targetThreadId,
  };
};

const errorText = (cause: unknown) =>
  typeof cause === "object" &&
  cause !== null &&
  "detail" in cause &&
  typeof cause.detail === "string"
    ? cause.detail
    : cause instanceof Error
      ? cause.message
      : String(cause);

export const makeQuietRuns = Effect.gen(function* () {
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const repository = yield* RoutineRepository;
  const bots = yield* ProjectionBotRepository;
  const messages = yield* ProjectionThreadMessageRepository;
  // Calls in flight for one run and kind; the deterministic id catches the rest.
  const claiming = new Set<string>();

  const nowMillis = Effect.map(DateTime.now, DateTime.toEpochMillis);
  const shell = (threadId: ThreadId) =>
    snapshots.getThreadShellById(threadId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );

  /** The routine run a quiet thread works for, while it is still running. */
  const activeQuietRun = (quietThreadId: ThreadId) =>
    Effect.gen(function* () {
      const run = (yield* repository.listAllRuns).find(
        (candidate) =>
          candidate.threadRef === quietThreadId &&
          (candidate.status === "queued" || candidate.status === "running"),
      );
      if (run === undefined) return undefined;
      const routine = yield* repository.getById(run.routineId);
      return routine === null ? undefined : { run, routine };
    }).pipe(Effect.orElseSucceed(() => undefined));

  const followUpsAllowed: QuietRunsShape["followUpsAllowed"] = (botId) =>
    bots.getById({ botId }).pipe(
      Effect.map(
        (bot) =>
          Option.isSome(bot) &&
          bot.value.archivedAt === null &&
          botProactivity(bot.value).level !== "off",
      ),
      Effect.orElseSucceed(() => false),
    );

  const scheduleFollowUp: QuietRunsShape["scheduleFollowUp"] = (input) =>
    Effect.gen(function* () {
      if (!(yield* followUpsAllowed(input.botId))) {
        return yield* fail(
          "Follow-ups are off for this bot. The user can turn them on in the bot's settings; use a routine instead.",
        );
      }
      const fromQuietRun = isQuietRunThreadId(input.threadId);
      const quiet = fromQuietRun ? yield* activeQuietRun(input.threadId) : undefined;
      if (fromQuietRun && quiet === undefined) {
        return yield* fail("This check-in already ended.");
      }
      const caller = yield* shell(input.threadId);
      const targetThreadId = fromQuietRun ? caller?.parentThreadId : input.threadId;
      if (caller === undefined || targetThreadId == null) {
        return yield* fail("The current chat is unavailable.");
      }
      if (!fromQuietRun && caller.parentThreadId != null) {
        return yield* fail("Follow-ups can only be scheduled from a chat with the user.");
      }
      const target = fromQuietRun ? yield* shell(targetThreadId) : caller;
      if (target === undefined || target.archivedAt !== null) {
        return yield* fail("The chat this follow-up reports to is unavailable.");
      }
      const bot = yield* bots
        .getById({ botId: input.botId })
        .pipe(Effect.orElseSucceed(Option.none));
      const timezone =
        quiet?.routine.timezone ??
        (input.timezone !== null && isValidTimezone(input.timezone) ? input.timezone : null) ??
        (Option.isSome(bot) ? botProactivity(bot.value).timezone : null) ??
        Intl.DateTimeFormat().resolvedOptions().timeZone;
      const now = yield* nowMillis;
      const schedule = followUpSchedule(input.request, timezone, now);
      if (schedule === null) {
        return yield* fail("Give inMinutes, or a local date and time.");
      }
      if (fromQuietRun) {
        const due = onceScheduledAt(schedule, timezone);
        if (due - now < QUIET_RUN_LIMITS.minFollowUpLeadMinutesFromQuietRun * 60_000) {
          return yield* fail(
            `From a check-in, a follow-up must be at least ${QUIET_RUN_LIMITS.minFollowUpLeadMinutesFromQuietRun} minutes out.`,
          );
        }
      }
      // A quiet run's one follow-up has a fixed id, so the decider refuses a second.
      const routineId = RoutineId.make(
        fromQuietRun ? `follow-up:${input.threadId}` : `follow-up:${NodeCrypto.randomUUID()}`,
      );
      const createdAt = DateTime.formatIso(DateTime.makeUnsafe(now));
      yield* engine
        .dispatch({
          type: "routine.create-approved",
          commandId: CommandId.make(`server:follow-up:create:${routineId}`),
          routineId,
          origin: "bot",
          botId: input.botId,
          targetThreadId: target.id,
          job: input.request.title,
          procedure: input.request.note,
          schedule,
          timezone,
          skillAssignmentIds: [],
          connectorDependencies: [],
          projectId: target.projectId,
          sandbox: "local",
          approvalPolicy: "approval-required",
          delegateToBotId: null,
          createdAt,
        })
        .pipe(
          Effect.mapError((cause) =>
            fail(
              fromQuietRun && errorText(cause).includes("already exists")
                ? "You already scheduled a follow-up in this check-in."
                : errorText(cause),
            ),
          ),
        );
      yield* engine
        .dispatch({
          type: "routine.enable",
          commandId: CommandId.make(`server:follow-up:enable:${routineId}`),
          routineId,
          createdAt,
        })
        .pipe(Effect.mapError((cause) => fail(errorText(cause))));
      const routine = yield* repository.getById(routineId).pipe(Effect.orElseSucceed(() => null));
      if (routine === null) return yield* fail("The follow-up could not be read back.");
      return toView(routine);
    });

  const listFollowUps: QuietRunsShape["listFollowUps"] = (botId) =>
    repository.listAll.pipe(
      Effect.map((routines) =>
        routines
          .filter(
            (routine) =>
              routine.botId === botId &&
              routine.origin === "bot" &&
              PENDING_LIFECYCLES.has(routine.lifecycle),
          )
          .map(toView),
      ),
      Effect.orElseSucceed(() => []),
    );

  const cancelFollowUp: QuietRunsShape["cancelFollowUp"] = (botId, followUpId) =>
    Effect.gen(function* () {
      const routine = yield* repository.getById(followUpId).pipe(Effect.orElseSucceed(() => null));
      if (
        routine === null ||
        routine.botId !== botId ||
        routine.origin !== "bot" ||
        routine.lifecycle === "deleted"
      ) {
        return yield* fail(`No follow-up '${followUpId}' was found. List them first.`);
      }
      yield* engine
        .dispatch({
          type: "routine.delete",
          commandId: CommandId.make(`server:follow-up:cancel:${followUpId}`),
          routineId: followUpId,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        })
        .pipe(Effect.mapError((cause) => fail(errorText(cause))));
      return toView(routine);
    });

  const claimSpeech: QuietRunsShape["claimSpeech"] = (quietThreadId, kind) =>
    Effect.gen(function* () {
      const quiet = yield* activeQuietRun(quietThreadId);
      const caller = yield* shell(quietThreadId);
      const targetThreadId = caller?.parentThreadId;
      if (quiet === undefined || targetThreadId == null) {
        return yield* fail("This check-in already ended.");
      }
      const target = yield* shell(targetThreadId);
      if (target === undefined || target.archivedAt !== null) {
        return yield* fail("The chat is unavailable, so stay quiet.");
      }
      if (isChatBusy(target)) {
        return yield* fail(
          "The user is busy in this chat right now. Don't message; schedule a follow-up with akeru_follow_up if it still matters later.",
        );
      }
      const messageId = MessageId.make(quietRunMessageId(quiet.run.id, kind));
      const posted = yield* messages
        .getByMessageId({ messageId })
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(posted) || claiming.has(messageId)) {
        return yield* fail(
          kind === "message"
            ? "You already messaged the user in this check-in. End with a line for your log."
            : "You already sent a card in this check-in.",
        );
      }
      const now = yield* nowMillis;
      const recent = yield* messages
        .listQuietMessagesForBot({
          botId: quiet.routine.botId,
          since: DateTime.formatIso(DateTime.makeUnsafe(now - DAY_MS)),
        })
        .pipe(Effect.orElseSucceed(() => []));
      if (recent.length >= QUIET_RUN_LIMITS.proactivePostsPerBotPerDay) {
        return yield* fail(
          `You already messaged the user on your own ${recent.length} times today, the daily limit. Stay quiet; schedule a follow-up for tomorrow if it matters.`,
        );
      }
      claiming.add(messageId);
      return {
        runId: quiet.run.id,
        botId: quiet.routine.botId,
        targetThreadId: target.id,
        messageId,
      } satisfies QuietSpeechClaim;
    });

  const postMessage: QuietRunsShape["postMessage"] = (claim, text) =>
    Effect.gen(function* () {
      const createdAt = DateTime.formatIso(yield* DateTime.now);
      yield* engine.dispatch({
        type: "thread.message.assistant.delta",
        commandId: CommandId.make(`server:quiet:delta:${claim.messageId}`),
        threadId: claim.targetThreadId,
        messageId: claim.messageId,
        delta: text,
        respondingBotId: claim.botId,
        createdAt,
      });
      yield* engine.dispatch({
        type: "thread.message.assistant.complete",
        commandId: CommandId.make(`server:quiet:complete:${claim.messageId}`),
        threadId: claim.targetThreadId,
        messageId: claim.messageId,
        respondingBotId: claim.botId,
        createdAt,
      });
    }).pipe(
      Effect.mapError((cause) => fail(errorText(cause))),
      Effect.ensuring(Effect.sync(() => claiming.delete(claim.messageId))),
    );

  return {
    followUpsAllowed,
    scheduleFollowUp,
    listFollowUps,
    cancelFollowUp,
    claimSpeech,
    postMessage,
  } satisfies QuietRunsShape;
});

export const QuietRunsLive = Layer.effect(QuietRuns, makeQuietRuns).pipe(
  Layer.provide(RoutineRepositoryLive),
);
