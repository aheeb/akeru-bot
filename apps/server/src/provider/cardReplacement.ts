import { isChatCardReplaced, type MessageId, type OrchestrationCommand } from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";

type CardPostCommand = Extract<OrchestrationCommand, { type: "thread.message.card.post" }>;

/**
 * Posts a bot's card. When `replacesCardId` names the bot's earlier unanswered
 * card in the same chat, the post closes it in the same step, so only the
 * newest draft can be answered and no one can answer the earlier one after its
 * revision appears. Anything else is left alone. Returns whether the earlier
 * card now reads as replaced.
 */
export const postCardRevision = <E>(input: {
  readonly messages: ProjectionThreadMessageRepository["Service"] | undefined;
  readonly dispatch: (command: OrchestrationCommand) => Effect.Effect<unknown, E>;
  readonly command: CardPostCommand;
  readonly replacesCardId: MessageId | undefined;
}): Effect.Effect<boolean, E> =>
  Effect.gen(function* () {
    const { messages, replacesCardId } = input;
    const readEarlier =
      messages && replacesCardId !== undefined
        ? messages.getByMessageId({ messageId: replacesCardId }).pipe(
            Effect.map(Option.getOrUndefined),
            Effect.orElseSucceed(() => undefined),
          )
        : Effect.succeed(undefined);
    const earlier = yield* readEarlier;
    const replaceable =
      earlier !== undefined &&
      earlier.threadId === input.command.threadId &&
      earlier.card != null &&
      !earlier.cardResponse;
    yield* input.dispatch(
      replaceable && replacesCardId !== undefined
        ? { ...input.command, replacesMessageId: replacesCardId }
        : input.command,
    );
    if (!replaceable) return false;
    // Answered in the meantime, the earlier card keeps that answer.
    return isChatCardReplaced((yield* readEarlier)?.cardResponse);
  });
