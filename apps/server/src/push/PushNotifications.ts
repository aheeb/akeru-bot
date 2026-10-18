import {
  type AuthSessionId,
  MessageId,
  PushDeviceError,
  type PushDeviceRegisterInput,
  type PushDeviceRegisterResult,
  type PushDeviceUnregisterInput,
  type PushDeviceUnregisterResult,
} from "@akeru/contracts";
import { makeDrainableWorker } from "@akeru/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { forkParked } from "../serverActivation.ts";
import {
  apnsBundleAllowed,
  type ApnsCredentials,
  ApnsTransport,
  ApnsTransportLive,
  loadApnsCredentials,
  makeApnsSender,
} from "./Apns.ts";
import {
  buildPushPayload,
  isChatMutedForDevice,
  makePushAttentionTracker,
  makeRecentKeys,
  type PushAttention,
  pushBody,
  pushCollapseId,
  threadWantsPush,
} from "./PushAttention.ts";
import { PushDeviceRepository, PushDeviceRepositoryLive } from "./PushDeviceRepository.ts";

export interface PushNotificationsShape {
  /** True when APNs credentials are configured and pushes are sent. */
  readonly enabled: boolean;
  readonly registerDevice: (
    sessionId: AuthSessionId,
    input: PushDeviceRegisterInput,
  ) => Effect.Effect<PushDeviceRegisterResult, PushDeviceError>;
  readonly unregisterDevice: (
    sessionId: AuthSessionId,
    input: PushDeviceUnregisterInput,
  ) => Effect.Effect<PushDeviceUnregisterResult, PushDeviceError>;
  /** Subscribes to domain events and sends pushes while the server runs. */
  readonly start: Effect.Effect<void, never, Scope.Scope>;
  /** Resolves once every event published so far has been handled and its pushes sent. For tests. */
  readonly drain: Effect.Effect<void>;
}

/**
 * Remote push for the iPhone app: device registrations plus the attention
 * reactor that sends APNs alerts when a bot finishes, asks for approval or an
 * answer, or fails, mirroring the client's local notifications.
 */
export class PushNotifications extends Context.Service<PushNotifications, PushNotificationsShape>()(
  "akeru-bot/push/PushNotifications",
) {}

const SEND_CONCURRENCY = 4;

export const makePushNotifications = Effect.fn("makePushNotifications")(function* (options: {
  readonly credentials: ApnsCredentials | null;
  readonly retryDelay?: (retry: number) => Duration.Duration;
}) {
  const devices = yield* PushDeviceRepository;
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const messages = yield* Effect.serviceOption(ProjectionThreadMessageRepository);
  const environmentId = yield* (yield* ServerEnvironment).getEnvironmentId;
  const transport = yield* ApnsTransport;
  const { credentials } = options;
  const sender = credentials
    ? yield* makeApnsSender({
        credentials,
        transport,
        ...(options.retryDelay ? { retryDelay: options.retryDelay } : {}),
      })
    : null;

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const registerDevice: PushNotificationsShape["registerDevice"] = (sessionId, input) =>
    Effect.gen(function* () {
      yield* devices.upsert({
        token: input.token.toLowerCase(),
        sessionId,
        platform: input.platform,
        apnsEnvironment: input.apnsEnvironment,
        bundleId: input.bundleId,
        mutedBotIds: [...new Set(input.mutedBotIds)],
        locale: input.locale ?? null,
        updatedAt: yield* nowIso,
      });
      return { enabled: sender !== null };
    }).pipe(
      Effect.mapError(() => new PushDeviceError({ message: "Could not save the push device." })),
    );

  const unregisterDevice: PushNotificationsShape["unregisterDevice"] = (sessionId, input) =>
    devices.unregister({ token: input.token.toLowerCase(), sessionId }).pipe(
      Effect.map((removed) => ({ removed })),
      Effect.mapError(() => new PushDeviceError({ message: "Could not remove the push device." })),
    );

  const recent = makeRecentKeys();

  // A streamed message settles with empty event text; the projection has the full text.
  const withMessageText = (attention: PushAttention) =>
    attention.message === null ||
    attention.message.text.trim().length > 0 ||
    Option.isNone(messages)
      ? Effect.succeed(attention)
      : messages.value
          .getByMessageId({ messageId: MessageId.make(attention.message.messageId) })
          .pipe(
            Effect.map((stored) =>
              Option.isSome(stored) && attention.message !== null
                ? { ...attention, message: { ...attention.message, text: stored.value.text } }
                : attention,
            ),
            Effect.orElseSucceed(() => attention),
          );

  const deliver = Effect.fn("PushNotifications.deliver")(function* (raw: PushAttention) {
    if (sender === null || !recent.claim(raw.key)) return;
    const attention = yield* withMessageText(raw);
    const thread = yield* snapshots.getThreadShellById(attention.threadId);
    if (Option.isNone(thread) || !threadWantsPush(thread.value)) return;
    const shell = thread.value;
    const targets = (yield* devices.listActive(yield* nowIso)).filter(
      (device) =>
        device.platform === "ios" &&
        apnsBundleAllowed(credentials?.bundleId ?? null, device.bundleId),
    );
    if (targets.length === 0) return;

    const group =
      shell.groupId && snapshots.getGroupById
        ? Option.getOrNull(yield* snapshots.getGroupById(shell.groupId))
        : null;
    // A quiet-run message is titled with the bot that posted it.
    const botId =
      attention.message?.botId ??
      shell.latestTurn?.respondingBotId ??
      shell.respondingBotId ??
      shell.botId ??
      null;
    const bot =
      botId && snapshots.getBotById ? Option.getOrNull(yield* snapshots.getBotById(botId)) : null;
    const name = bot?.name ?? group?.name ?? shell.title;
    const payload = buildPushPayload({
      environmentId,
      threadId: shell.id,
      attention,
      title: name,
      body: pushBody({ attention, latestMessagePreview: shell.latestMessagePreview ?? null, name }),
    });
    const collapseId = pushCollapseId(environmentId, shell.id);

    const audience = targets.filter(
      (device) =>
        !isChatMutedForDevice({
          thread: shell,
          group,
          mutedBotIds: new Set(device.mutedBotIds),
          postingBotId: attention.message?.botId ?? null,
        }),
    );
    yield* Effect.forEach(
      audience,
      (device) =>
        sender.send(device, { collapseId, payload }).pipe(
          Effect.flatMap((outcome) => {
            switch (outcome._tag) {
              case "Sent":
                return Effect.void;
              case "InvalidToken":
                return devices.removeToken(device).pipe(
                  Effect.flatMap((removed) =>
                    removed
                      ? Effect.logInfo("removed push device that APNs no longer accepts", {
                          reason: outcome.reason,
                          bundleId: device.bundleId,
                          apnsEnvironment: device.apnsEnvironment,
                        })
                      : Effect.logInfo("kept push device re-registered after APNs rejected it", {
                          reason: outcome.reason,
                          bundleId: device.bundleId,
                          apnsEnvironment: device.apnsEnvironment,
                        }),
                  ),
                );
              case "Failed":
                return Effect.logWarning("APNs push failed", {
                  status: outcome.status,
                  reason: outcome.reason,
                  pushReason: attention.reason,
                });
            }
          }),
        ),
      { concurrency: SEND_CONCURRENCY, discard: true },
    );
  });

  const deliverSafely = (attention: PushAttention) =>
    deliver(attention).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logWarning("push notification reactor failed", {
              pushReason: attention.reason,
              cause: Cause.pretty(cause),
            }),
      ),
    );

  const worker = yield* makeDrainableWorker(deliverSafely);
  const tracker = makePushAttentionTracker();
  // Highest event sequence handed to the tracker, so `drain` can wait for the subscriber too.
  const seenSequence = yield* SubscriptionRef.make(0);
  let started = false;

  const start: PushNotificationsShape["start"] = Effect.gen(function* () {
    if (sender === null) return;
    // Subscribe before parking so no event between startup and activation is missed.
    const events = yield* engine.subscribeDomainEvents;
    yield* SubscriptionRef.set(seenSequence, yield* engine.latestSequence);
    started = true;
    yield* forkParked(
      Stream.runForEach(events, (event) => {
        const attention = tracker.observe(event);
        return (attention ? worker.enqueue(attention) : Effect.void).pipe(
          Effect.andThen(
            SubscriptionRef.update(seenSequence, (seen) => Math.max(seen, event.sequence)),
          ),
        );
      }),
    );
  });

  const drain: PushNotificationsShape["drain"] = Effect.gen(function* () {
    if (!started) return;
    const target = yield* engine.latestSequence;
    yield* SubscriptionRef.changes(seenSequence).pipe(
      Stream.filter((seen) => seen >= target),
      Stream.runHead,
    );
    yield* worker.drain;
  });

  return {
    enabled: sender !== null,
    registerDevice,
    unregisterDevice,
    start,
    drain,
  } satisfies PushNotificationsShape;
});

const makeFromSecrets = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const load = yield* loadApnsCredentials(config.secretsDir);
  switch (load._tag) {
    case "Loaded":
      yield* Effect.logInfo("remote push enabled", { keyId: load.credentials.keyId });
      break;
    case "Missing":
      yield* Effect.logInfo("remote push disabled: no APNs credentials", {
        directory: load.directory,
      });
      break;
    case "Invalid":
      yield* Effect.logWarning("remote push disabled: APNs credentials are invalid", {
        directory: load.directory,
        reason: load.reason,
      });
      break;
  }
  return yield* makePushNotifications({
    credentials: load._tag === "Loaded" ? load.credentials : null,
  });
});

export const PushNotificationsLive = Layer.effect(PushNotifications, makeFromSecrets).pipe(
  Layer.provide(Layer.mergeAll(PushDeviceRepositoryLive, ApnsTransportLive)),
);
