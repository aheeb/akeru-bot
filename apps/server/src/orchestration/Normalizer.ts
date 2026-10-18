import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import {
  type ChatCardValues,
  chatCardActionNotifiesBot,
  type ClientOrchestrationCommand,
  isChatCardFieldEditable,
  type MessageId,
  type ThreadId,
  type IsoDateTime,
  type OrchestrationCommand,
  OrchestrationDispatchCommandError,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@akeru/contracts";

import {
  createAttachmentId,
  planAttachmentClaim,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPath,
} from "../attachmentStore.ts";
import { ServerConfig } from "../config.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { parseBase64DataUrl } from "../imageMime.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";

export const canonicalizeClientCommandTimestamps = (
  command: ClientOrchestrationCommand,
  receivedAt: IsoDateTime,
): ClientOrchestrationCommand => {
  const canonicalCommand =
    command.type === "thread.message.reaction.set"
      ? { ...command, updatedAt: receivedAt }
      : "createdAt" in command
        ? {
            ...command,
            createdAt: receivedAt,
          }
        : command;

  if (canonicalCommand.type !== "thread.turn.start" || !canonicalCommand.bootstrap?.createThread) {
    return canonicalCommand;
  }

  return {
    ...canonicalCommand,
    bootstrap: {
      ...canonicalCommand.bootstrap,
      createThread: {
        ...canonicalCommand.bootstrap.createThread,
        createdAt: receivedAt,
      },
    },
  };
};

const removeClaimedAttachmentPaths = Effect.fn("Normalizer.removeClaimedAttachmentPaths")(
  function* (attachmentPaths: ReadonlyArray<string>) {
    if (attachmentPaths.length === 0) {
      return;
    }
    const fileSystem = yield* FileSystem.FileSystem;
    yield* Effect.forEach(
      attachmentPaths,
      (attachmentPath) =>
        fileSystem.remove(attachmentPath, { force: true }).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Failed to remove an unclaimed attachment copy.", {
              attachmentPath,
              cause,
            }),
          ),
          Effect.orElseSucceed(() => undefined),
        ),
      { concurrency: 1 },
    );
  },
);

/**
 * Loads the card a client is answering and checks the answer against it. The
 * command read model starts without messages after a restart, so the card is
 * read from the projection here and handed to the decider with the command.
 */
const resolveCardAnswer = Effect.fn("Normalizer.resolveCardAnswer")(function* (input: {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly actionId: string;
  readonly values: ChatCardValues;
  readonly wakesBot: boolean;
}) {
  const fail = (message: string) => new OrchestrationDispatchCommandError({ message });
  const messages = yield* Effect.serviceOption(ProjectionThreadMessageRepository);
  if (Option.isNone(messages)) {
    return yield* fail("Cards are not available on this server.");
  }
  const row = yield* messages.value
    .getByMessageId({ messageId: input.messageId })
    .pipe(Effect.mapError(() => fail("This card could not be loaded. Try again.")));
  const message = Option.getOrUndefined(row);
  const card = message?.card ?? undefined;
  if (!message || message.threadId !== input.threadId || !card) {
    return yield* fail("This card is no longer in the chat.");
  }
  if (message.cardResponse) {
    return yield* fail("This card was already answered.");
  }
  // Credential values travel only over credential.submit, so the chat never holds them.
  if (card.kind === "credential" && (input.wakesBot || Object.keys(input.values).length > 0)) {
    return yield* fail("Save this card with its Save button so its details stay out of the chat.");
  }
  const action = card.actions.find((entry) => entry.id === input.actionId);
  if (!action) {
    return yield* fail("That card action no longer exists.");
  }
  if (chatCardActionNotifiesBot(action) !== input.wakesBot) {
    return yield* fail(
      input.wakesBot
        ? `“${action.label}” does not message the bot.`
        : `“${action.label}” must be sent to the bot.`,
    );
  }
  for (const fieldId of Object.keys(input.values)) {
    const field = card.fields.find((entry) => entry.id === fieldId);
    if (!field || !isChatCardFieldEditable(card, field)) {
      return yield* fail(`The card field '${fieldId}' cannot be changed.`);
    }
  }
  return { card, action };
});

/** A reaction targets a message in its own thread, read from the projection. */
const requireThreadMessage = Effect.fn("Normalizer.requireThreadMessage")(function* (input: {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
}) {
  const messages = yield* Effect.serviceOption(ProjectionThreadMessageRepository);
  if (Option.isNone(messages)) return;
  const row = yield* messages.value
    .getByMessageId({ messageId: input.messageId })
    .pipe(
      Effect.mapError(
        () =>
          new OrchestrationDispatchCommandError({ message: "This message could not be loaded." }),
      ),
    );
  if (Option.isNone(row) || row.value.threadId !== input.threadId) {
    return yield* new OrchestrationDispatchCommandError({
      message: "This message is no longer in the chat.",
    });
  }
});

export const normalizeDispatchCommand = (command: ClientOrchestrationCommand) =>
  Effect.gen(function* () {
    const receivedAt = DateTime.formatIso(yield* DateTime.now);
    const canonicalCommand = canonicalizeClientCommandTimestamps(command, receivedAt);
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const serverConfig = yield* ServerConfig;
    const workspacePaths = yield* WorkspacePaths.WorkspacePaths;

    const normalizeProjectWorkspaceRoot = (workspaceRoot: string) =>
      workspacePaths.normalizeWorkspaceRoot(workspaceRoot).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestrationDispatchCommandError({
              message: cause.message,
            }),
        ),
      );

    const normalizeProjectWorkspaceRootForCreate = (
      workspaceRoot: string,
      createIfMissing: boolean | undefined,
    ) =>
      workspacePaths
        .normalizeWorkspaceRoot(workspaceRoot, {
          createIfMissing: createIfMissing === true,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestrationDispatchCommandError({
                message: cause.message,
              }),
          ),
        );

    if (canonicalCommand.type === "project.create") {
      return {
        ...canonicalCommand,
        workspaceRoot: yield* normalizeProjectWorkspaceRootForCreate(
          canonicalCommand.workspaceRoot,
          canonicalCommand.createWorkspaceRootIfMissing,
        ),
        createWorkspaceRootIfMissing: canonicalCommand.createWorkspaceRootIfMissing === true,
      } satisfies OrchestrationCommand;
    }

    if (
      canonicalCommand.type === "project.meta.update" &&
      canonicalCommand.workspaceRoot !== undefined
    ) {
      return {
        ...canonicalCommand,
        workspaceRoot: yield* normalizeProjectWorkspaceRoot(canonicalCommand.workspaceRoot),
      } satisfies OrchestrationCommand;
    }

    if (canonicalCommand.type === "thread.message.reaction.set") {
      yield* requireThreadMessage(canonicalCommand);
      return canonicalCommand satisfies OrchestrationCommand;
    }

    if (canonicalCommand.type === "thread.card.respond") {
      yield* resolveCardAnswer({ ...canonicalCommand, wakesBot: false });
      return canonicalCommand satisfies OrchestrationCommand;
    }

    if (canonicalCommand.type !== "thread.turn.start") {
      return canonicalCommand as OrchestrationCommand;
    }

    const clientCardReply = canonicalCommand.message.cardReply;
    const cardReply =
      clientCardReply === undefined
        ? undefined
        : {
            ...clientCardReply,
            card: (yield* resolveCardAnswer({
              threadId: canonicalCommand.threadId,
              ...clientCardReply,
              wakesBot: true,
            })).card,
          };

    const claimedAttachmentPaths: string[] = [];
    const normalizedAttachments = yield* Effect.forEach(
      canonicalCommand.message.attachments,
      (attachment) =>
        Effect.gen(function* () {
          if (!("dataUrl" in attachment)) {
            const claim = planAttachmentClaim({
              attachmentsDir: serverConfig.attachmentsDir,
              threadId: canonicalCommand.threadId,
              attachmentId: attachment.id,
            });
            if (!claim.ok) {
              return yield* new OrchestrationDispatchCommandError({
                message: `Attachment '${attachment.name}' cannot be sent: ${claim.reason}.`,
              });
            }

            const info = yield* fileSystem.stat(claim.currentPath).pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestrationDispatchCommandError({
                    message: `Attachment '${attachment.name}' cannot be sent: attachment not found.`,
                    cause,
                  }),
              ),
            );
            if (Number(info.size) !== attachment.sizeBytes) {
              return yield* new OrchestrationDispatchCommandError({
                message: `Attachment '${attachment.name}' cannot be sent: stored size does not match.`,
              });
            }

            const normalizedAttachment =
              attachment.type === "file"
                ? { ...attachment, id: claim.finalId }
                : {
                    ...attachment,
                    id: claim.finalId,
                    mimeType: attachment.mimeType.toLowerCase(),
                  };
            const expectedPath = resolveAttachmentPath({
              attachmentsDir: serverConfig.attachmentsDir,
              attachment: normalizedAttachment,
            });
            if (expectedPath !== claim.finalPath) {
              return yield* new OrchestrationDispatchCommandError({
                message: `Attachment '${attachment.name}' cannot be sent: ${attachment.type} type does not match the upload.`,
              });
            }

            // Keep the pending copy until the turn succeeds. A failed thread
            // bootstrap can then retry with a fresh thread id.
            yield* fileSystem.copyFile(claim.currentPath, claim.finalPath).pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestrationDispatchCommandError({
                    message: `Failed to claim attachment '${attachment.name}' for this chat.`,
                    cause,
                  }),
              ),
            );
            claimedAttachmentPaths.push(claim.finalPath);

            return normalizedAttachment;
          }

          const parsed = parseBase64DataUrl(attachment.dataUrl);
          if (
            !parsed ||
            parsed.mimeType !== attachment.mimeType.toLowerCase() ||
            (attachment.type === "image" && !parsed.mimeType.startsWith("image/"))
          ) {
            return yield* new OrchestrationDispatchCommandError({
              message: `Invalid attachment payload for '${attachment.name}'.`,
            });
          }

          const bytes = Buffer.from(parsed.base64, "base64");
          const maxBytes =
            attachment.type === "image"
              ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
              : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
          if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
            return yield* new OrchestrationDispatchCommandError({
              message: `Attachment '${attachment.name}' is empty or too large.`,
            });
          }

          const attachmentId = createAttachmentId(canonicalCommand.threadId);
          if (!attachmentId) {
            return yield* new OrchestrationDispatchCommandError({
              message: "Failed to create a safe attachment id.",
            });
          }

          const persistedAttachment =
            attachment.type === "file"
              ? {
                  type: "file" as const,
                  id: attachmentId,
                  name: attachment.name,
                  mimeType: attachment.mimeType,
                  sizeBytes: bytes.byteLength,
                }
              : {
                  type: "image" as const,
                  id: attachmentId,
                  name: attachment.name,
                  mimeType: parsed.mimeType.toLowerCase(),
                  sizeBytes: bytes.byteLength,
                };

          const attachmentPath = resolveAttachmentPath({
            attachmentsDir: serverConfig.attachmentsDir,
            attachment: persistedAttachment,
          });
          if (!attachmentPath) {
            return yield* new OrchestrationDispatchCommandError({
              message: `Failed to resolve persisted path for '${attachment.name}'.`,
            });
          }

          yield* fileSystem.makeDirectory(path.dirname(attachmentPath), { recursive: true }).pipe(
            Effect.mapError(
              () =>
                new OrchestrationDispatchCommandError({
                  message: `Failed to create attachment directory for '${attachment.name}'.`,
                }),
            ),
          );
          yield* fileSystem.writeFile(attachmentPath, bytes).pipe(
            Effect.mapError(
              () =>
                new OrchestrationDispatchCommandError({
                  message: `Failed to persist attachment '${attachment.name}'.`,
                }),
            ),
          );

          return persistedAttachment;
        }),
      { concurrency: 1 },
    ).pipe(Effect.tapError(() => removeClaimedAttachmentPaths(claimedAttachmentPaths)));

    const { cardReply: _clientCardReply, ...message } = canonicalCommand.message;
    return {
      ...canonicalCommand,
      message: {
        ...message,
        attachments: normalizedAttachments,
        ...(cardReply !== undefined ? { cardReply } : {}),
      },
    } satisfies OrchestrationCommand;
  });

export const cleanupFailedUploadedAttachments = Effect.fn(
  "Normalizer.cleanupFailedUploadedAttachments",
)(function* (command: ClientOrchestrationCommand, normalizedCommand: OrchestrationCommand) {
  if (command.type !== "thread.turn.start" || normalizedCommand.type !== "thread.turn.start") {
    return;
  }

  const serverConfig = yield* ServerConfig;
  const claimedPaths: string[] = [];
  for (const [index, attachment] of normalizedCommand.message.attachments.entries()) {
    const original = command.message.attachments[index];
    if (
      !original ||
      "dataUrl" in original ||
      parseThreadSegmentFromAttachmentId(original.id) !== PENDING_ATTACHMENT_THREAD_SEGMENT
    ) {
      continue;
    }

    const claimedPath = resolveAttachmentPath({
      attachmentsDir: serverConfig.attachmentsDir,
      attachment,
    });
    if (claimedPath) {
      claimedPaths.push(claimedPath);
    }
  }
  yield* removeClaimedAttachmentPaths(claimedPaths);
});
