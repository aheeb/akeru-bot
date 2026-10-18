/**
 * Starts webhook and email routines when their event arrives.
 *
 * A webhook routine listens at `/api/routines/hooks/<hookId>`. The hook id is
 * an HMAC of the routine id under a server secret, so it is unguessable, needs
 * no storage, and stops working when the routine is deleted.
 *
 * An email routine reads a watched IMAP mailbox. The watcher checks each
 * mailbox an enabled email routine uses about once a minute, backs off after
 * failures, and matches each new message against that mailbox's routines.
 *
 * Events for one routine start at most one run every `ROUTINE_TRIGGER_MIN_GAP`.
 * Events in between fold into the next run: a webhook run carries the latest
 * call and a count, an email run up to five messages. While the routine's chat
 * is busy the events wait and are retried.
 */
import * as NodeCrypto from "node:crypto";

import {
  ROUTINE_WEBHOOK_PATH_PREFIX,
  RoutineReadError,
  type OrchestrationEvent,
  type RoutineId,
  type RoutineRunEvent,
  type RoutineWebhookResult,
} from "@akeru/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { ServerConfig } from "../config.ts";
import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { emailMatches, emailPromptText, emailRunEvent } from "./mail/emailMatch.ts";
import { RoutineMailboxes } from "./mail/Mailboxes.ts";
import { RoutineRepository } from "./Repository.ts";
import { RoutineRuntime, type RoutineTriggerEvent } from "./Runtime.ts";

/** Shortest gap between two runs a routine's events start. */
export const ROUTINE_TRIGGER_MIN_GAP = Duration.seconds(10);
/** How long events wait before trying again while the routine's chat is busy. */
export const ROUTINE_TRIGGER_BUSY_RETRY = Duration.seconds(15);
/** Busy retries before waiting events are dropped: about an hour. */
const BUSY_RETRY_LIMIT = 240;
/** Emails one run covers at most; older ones in a burst are counted, not shown. */
const MAX_EMAILS_PER_RUN = 5;
/** Characters of a webhook body a run's prompt includes. */
export const WEBHOOK_PROMPT_CHARS = 8000;
const MAILBOX_POLL_INTERVAL = Duration.minutes(1);
const MAILBOX_MAX_BACKOFF_MS = 30 * 60_000;
const WEBHOOK_KEY_SECRET = "routine-webhook-key";

export interface WebhookPayload {
  readonly contentType: string | null;
  readonly body: Uint8Array;
  /** True when the body was longer than the accepted size and was cut off. */
  readonly truncated: boolean;
}

/** `inactive` is a webhook routine that exists but is off, paused, or a draft. */
export type WebhookOutcome = "accepted" | "not-found" | "inactive";

export interface RoutineTriggersShape {
  /** Where a webhook routine listens. Fails for a routine that is not a webhook routine. */
  readonly webhookFor: (
    routineId: RoutineId,
  ) => Effect.Effect<RoutineWebhookResult, RoutineReadError>;
  /** Takes a webhook call. Answers at once; the run starts in the background. */
  readonly acceptWebhook: (
    hookId: string,
    payload: WebhookPayload,
  ) => Effect.Effect<WebhookOutcome>;
  /** One pass of the mailbox watcher. */
  readonly pollMailboxes: Effect.Effect<void>;
  readonly start: Effect.Effect<void, never, Scope.Scope>;
}

export class RoutineTriggers extends Context.Service<RoutineTriggers, RoutineTriggersShape>()(
  "akeru-bot/routines/RoutineTriggers",
) {}

interface TriggerItem {
  readonly receivedAt: string;
  readonly context: string;
  readonly event: RoutineRunEvent;
}

interface PendingEvents {
  readonly trigger: "webhook" | "email";
  items: TriggerItem[];
  count: number;
}

interface RoutineTriggerState {
  lastStartedAt: number;
  pending: PendingEvents | null;
  flushing: boolean;
}

/** A webhook body as a prompt shows it: pretty JSON when it parses, else text, cut to size. */
export function webhookPromptText(payload: WebhookPayload, receivedAt: string): string {
  const raw = new TextDecoder().decode(payload.body);
  let body = raw;
  const looksJson = /json/i.test(payload.contentType ?? "") || /^\s*[[{]/.test(raw);
  if (looksJson && !payload.truncated) {
    try {
      body = JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      body = raw;
    }
  }
  const cut = body.length > WEBHOOK_PROMPT_CHARS || payload.truncated;
  const shown = body.length > WEBHOOK_PROMPT_CHARS ? body.slice(0, WEBHOOK_PROMPT_CHARS) : body;
  return [
    "Webhook call",
    `Content-Type: ${payload.contentType ?? "(none)"}`,
    `Received: ${receivedAt}`,
    "",
    shown.trim().length > 0 ? shown : "(empty body)",
    ...(cut ? ["", "(The body was cut off here.)"] : []),
  ].join("\n");
}

/** Folds waiting events into one run. */
export function mergeTriggerEvents(pending: PendingEvents): RoutineTriggerEvent {
  const latest = pending.items[pending.items.length - 1]!;
  if (pending.trigger === "webhook") {
    const earlier = pending.count - 1;
    return {
      trigger: "webhook",
      receivedAt: latest.receivedAt,
      event: { count: pending.count },
      context:
        earlier > 0
          ? `${earlier} earlier ${earlier === 1 ? "call" : "calls"} came in just before this one and ${earlier === 1 ? "is" : "are"} covered by this run. This is the latest call.\n\n${latest.context}`
          : latest.context,
    };
  }
  const first = pending.items[0]!;
  const skipped = pending.count - pending.items.length;
  const shown = pending.items.map((item, index) =>
    pending.items.length > 1
      ? `Email ${index + 1} of ${pending.items.length}\n${item.context}`
      : item.context,
  );
  return {
    trigger: "email",
    receivedAt: latest.receivedAt,
    event: { ...first.event, count: pending.count },
    context: [
      ...(skipped > 0
        ? [`${skipped} older matching ${skipped === 1 ? "email was" : "emails were"} not included.`]
        : []),
      ...shown,
    ].join("\n\n---\n\n"),
  };
}

export const hookIdFor = (key: Uint8Array, routineId: string) =>
  NodeCrypto.createHmac("sha256", key)
    .update(`routine-webhook:${routineId}`)
    .digest("base64url")
    .slice(0, 32);

const sameHookId = (left: string, right: string) => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && NodeCrypto.timingSafeEqual(a, b);
};

export const makeRoutineTriggers = Effect.gen(function* () {
  const runtime = yield* RoutineRuntime;
  const repository = yield* RoutineRepository;
  const mailboxes = yield* RoutineMailboxes;
  const secrets = yield* ServerSecretStore;
  const config = yield* ServerConfig;
  const engine = yield* Effect.serviceOption(OrchestrationEngineService);
  const scope = yield* Effect.scope;

  const states = new Map<string, RoutineTriggerState>();
  const backoff = new Map<string, { failures: number; nextAt: number }>();
  let webhookKey: Uint8Array | null = null;

  const key = Effect.gen(function* () {
    if (webhookKey !== null) return webhookKey;
    webhookKey = yield* secrets.getOrCreateRandom(WEBHOOK_KEY_SECRET, 32);
    return webhookKey;
  });

  const startPending = Effect.fn("RoutineTriggers.startPending")(function* (routineId: RoutineId) {
    const state = states.get(routineId);
    if (state === undefined) return;
    let busyRetries = 0;
    for (;;) {
      const now = yield* Clock.currentTimeMillis;
      const wait = state.lastStartedAt + Duration.toMillis(ROUTINE_TRIGGER_MIN_GAP) - now;
      if (wait > 0) yield* Effect.sleep(Duration.millis(wait));
      const pending = state.pending;
      if (pending === null) {
        state.flushing = false;
        break;
      }
      state.pending = null;
      const outcome = yield* runtime
        .runTriggered(routineId, mergeTriggerEvents(pending))
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("routine trigger run failed to start", { routineId, cause }).pipe(
              Effect.as("skipped" as const),
            ),
          ),
        );
      if (outcome === "busy") {
        const newer = state.pending as PendingEvents | null;
        state.pending =
          newer !== null && newer.trigger === pending.trigger
            ? {
                trigger: pending.trigger,
                items: [...pending.items, ...newer.items].slice(
                  pending.trigger === "webhook" ? -1 : -MAX_EMAILS_PER_RUN,
                ),
                count: pending.count + newer.count,
              }
            : (newer ?? pending);
        busyRetries += 1;
        if (busyRetries > BUSY_RETRY_LIMIT) {
          yield* Effect.logWarning("routine trigger dropped events after waiting for a busy chat", {
            routineId,
            count: state.pending.count,
          });
          state.pending = null;
          break;
        }
        yield* Effect.sleep(ROUTINE_TRIGGER_BUSY_RETRY);
        continue;
      }
      busyRetries = 0;
      if (outcome === "started") state.lastStartedAt = yield* Clock.currentTimeMillis;
    }
  });

  /** Queues an event for a routine and starts it when the routine may run. */
  const enqueue = Effect.fn("RoutineTriggers.enqueue")(function* (
    routineId: RoutineId,
    trigger: "webhook" | "email",
    item: TriggerItem,
  ) {
    const state = states.get(routineId) ?? {
      lastStartedAt: Number.NEGATIVE_INFINITY,
      pending: null,
      flushing: false,
    };
    states.set(routineId, state);
    if (state.pending === null || state.pending.trigger !== trigger) {
      state.pending = { trigger, items: [], count: 0 };
    }
    state.pending.count += 1;
    state.pending.items = [...state.pending.items, item].slice(
      trigger === "webhook" ? -1 : -MAX_EMAILS_PER_RUN,
    );
    if (state.flushing) return;
    state.flushing = true;
    yield* startPending(routineId).pipe(
      Effect.ensuring(Effect.sync(() => void (state.flushing = false))),
      Effect.forkIn(scope),
    );
  });

  const webhookFor: RoutineTriggersShape["webhookFor"] = (routineId) =>
    Effect.gen(function* () {
      const routine = yield* repository
        .getById(routineId)
        .pipe(
          Effect.mapError((cause) => new RoutineReadError({ routineId, message: cause.message })),
        );
      if (
        routine === null ||
        routine.lifecycle === "deleted" ||
        routine.schedule.kind !== "webhook"
      ) {
        return yield* new RoutineReadError({
          routineId,
          message: "This routine does not run on a webhook.",
        });
      }
      const hookKey = yield* key.pipe(
        Effect.mapError(
          () => new RoutineReadError({ routineId, message: "The webhook key could not be read." }),
        ),
      );
      return {
        path: `${ROUTINE_WEBHOOK_PATH_PREFIX}${hookIdFor(hookKey, routine.id)}`,
        publicOrigin: config.publicOrigin?.replace(/\/$/, "") || null,
      };
    });

  const acceptWebhook: RoutineTriggersShape["acceptWebhook"] = (hookId, payload) =>
    Effect.gen(function* () {
      const hookKey = yield* key;
      const routine = (yield* repository.listAll).find(
        (candidate) =>
          candidate.lifecycle !== "deleted" &&
          candidate.schedule.kind === "webhook" &&
          sameHookId(hookIdFor(hookKey, candidate.id), hookId),
      );
      if (routine === undefined) return "not-found" as const;
      if (!routine.enabled) return "inactive" as const;
      const receivedAt = DateTime.formatIso(yield* DateTime.now);
      yield* Effect.logDebug("routine webhook accepted", {
        routineId: routine.id,
        bytes: payload.body.byteLength,
      });
      yield* enqueue(routine.id, "webhook", {
        receivedAt,
        context: webhookPromptText(payload, receivedAt),
        event: { count: 1 },
      });
      return "accepted" as const;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("routine webhook failed", { cause }).pipe(
          Effect.as("not-found" as const),
        ),
      ),
    );

  const pollMailbox = Effect.fn("RoutineTriggers.pollMailbox")(function* (
    mailboxId: string,
    routineIds: ReadonlyArray<RoutineId>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const wait = backoff.get(mailboxId);
    if (wait !== undefined && wait.nextAt > now) return;
    const polled = yield* mailboxes.poll(mailboxId).pipe(Effect.result);
    if (polled._tag === "Failure") {
      const failures = (wait?.failures ?? 0) + 1;
      backoff.set(mailboxId, {
        failures,
        nextAt:
          now +
          Math.min(
            Duration.toMillis(MAILBOX_POLL_INTERVAL) * 2 ** failures,
            MAILBOX_MAX_BACKOFF_MS,
          ),
      });
      yield* Effect.logWarning("routine mailbox check failed", {
        mailboxId,
        reason: polled.failure.message,
        failures,
      });
      return;
    }
    backoff.delete(mailboxId);
    if (polled.success.length === 0) return;
    // Read the routines again: one may have been paused or edited during the check.
    const routines = yield* repository.listEnabled;
    const receivedAt = DateTime.formatIso(yield* DateTime.now);
    for (const message of polled.success) {
      for (const routine of routines) {
        if (
          !routineIds.includes(routine.id) ||
          routine.schedule.kind !== "email" ||
          routine.schedule.mailboxId !== mailboxId ||
          !emailMatches(routine.schedule.match, message)
        ) {
          continue;
        }
        yield* enqueue(routine.id, "email", {
          receivedAt,
          context: emailPromptText(message),
          event: emailRunEvent(message),
        });
      }
    }
  });

  const pollMailboxes: RoutineTriggersShape["pollMailboxes"] = Effect.gen(function* () {
    const byMailbox = new Map<string, RoutineId[]>();
    for (const routine of yield* repository.listEnabled) {
      if (routine.schedule.kind !== "email") continue;
      byMailbox.set(routine.schedule.mailboxId, [
        ...(byMailbox.get(routine.schedule.mailboxId) ?? []),
        routine.id,
      ]);
    }
    for (const [mailboxId, routineIds] of byMailbox) {
      yield* pollMailbox(mailboxId, routineIds);
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logError("routine mailbox watcher pass failed", { cause })),
  );

  // A mailbox that starts serving a routine starts from its newest message, so
  // turning a routine on never runs it for mail that arrived while nothing
  // watched the inbox. Mailboxes already in use keep their place.
  const startWatching = Effect.fn("RoutineTriggers.startWatching")(function* (
    event: OrchestrationEvent,
  ) {
    if (event.type !== "routine.enabled") return;
    const routine = event.payload.routine;
    if (routine.schedule.kind !== "email") return;
    const mailboxId = routine.schedule.mailboxId;
    const others = (yield* repository.listEnabled).filter(
      (candidate) =>
        candidate.id !== routine.id &&
        candidate.schedule.kind === "email" &&
        candidate.schedule.mailboxId === mailboxId,
    );
    if (others.length > 0) return;
    yield* mailboxes.restartWatch(mailboxId);
    yield* mailboxes.poll(mailboxId).pipe(Effect.ignore);
  });

  const start: RoutineTriggersShape["start"] = Effect.gen(function* () {
    if (Option.isSome(engine)) {
      yield* Effect.forkScoped(
        engine.value.streamDomainEvents.pipe(
          Stream.runForEach((event) =>
            startWatching(event).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("routine mailbox watch start failed", { cause }),
              ),
            ),
          ),
        ),
      );
    }
    yield* Effect.forkScoped(
      pollMailboxes.pipe(Effect.repeat(Schedule.spaced(MAILBOX_POLL_INTERVAL))),
    );
  });

  return RoutineTriggers.of({ webhookFor, acceptWebhook, pollMailboxes, start });
});

export const RoutineTriggersLive = Layer.effect(RoutineTriggers, makeRoutineTriggers);
