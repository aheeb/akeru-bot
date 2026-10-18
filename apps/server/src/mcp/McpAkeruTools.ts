import {
  AKERU_CREATE_ROUTINE_TOOL_NAME,
  AKERU_SETTINGS_TOOL_DESCRIPTIONS,
  AKERU_SETTINGS_TOOL_IDS,
  AkeruCreateRoutineInput,
  AkeruSettingsToolInputSchemas,
  type AkeruSettingsToolId,
  CHAT_CARD_REPLACED_ACTION_ID,
  ChatCard,
  MessageId,
  TrimmedNonEmptyString,
  type ThreadId,
  akeruSettingsToolApprovalClass,
} from "@akeru/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { McpSchema, McpServer, type Tool } from "effect/unstable/ai";

import {
  AKERU_REQUEST_CREDENTIAL_TOOL_DESCRIPTION,
  AKERU_REQUEST_CREDENTIAL_TOOL_NAME,
  AkeruRequestCredentialInput,
} from "../provider/AkeruCredentialRequest.ts";
import {
  AkeruSettingsToolError,
  type AkeruSettingsToolsShape,
  readActiveAkeruSettingsTools,
} from "../provider/AkeruSettingsTools.ts";
import { akeruToolJsonSchema } from "../provider/AkeruToolJsonSchema.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";

/**
 * The Akeru tools for bots that run outside Mastra (Claude, Grok, OpenCode):
 * settings tools, credential and chat cards, and routines. They share the
 * Mastra handlers. Mastra asks for approval in its own tool flow; here an
 * action that needs approval posts a Confirm card instead, and runs when the
 * bot calls again with the same arguments after the person tapped Confirm.
 */

const CONFIRM_ACTION_ID = "confirm";
const CANCEL_ACTION_ID = "cancel";

const toolError = (message: string) => new AkeruSettingsToolError({ message });

const withoutNulls = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null))
    : {};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined && entry !== null)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Confirm cards waiting on the person, by chat, tool, and exact arguments. */
const pendingConfirmations = new Map<string, MessageId>();

interface Confirmation {
  readonly title: string;
  readonly body: string;
}

/**
 * Runs `run` only after the person confirmed this exact call on a card. The
 * first call posts the card; a repeat call with the same arguments runs once
 * Confirm is tapped, reports Cancel, or says the card is still open.
 */
const confirmThen = (
  tools: AkeruSettingsToolsShape,
  threadId: ThreadId,
  toolName: string,
  input: unknown,
  confirmation: Confirmation,
  run: Effect.Effect<unknown, AkeruSettingsToolError>,
) =>
  Effect.gen(function* () {
    const key = `${threadId}\u0000${toolName}\u0000${canonical(input)}`;
    const cardId = pendingConfirmations.get(key);
    if (cardId) {
      const answer = yield* tools.readCardAnswer(threadId, cardId);
      if (answer === CONFIRM_ACTION_ID) {
        pendingConfirmations.delete(key);
        return yield* run;
      }
      if (answer === null) {
        return {
          status: "awaiting-confirmation",
          cardId,
          note: "The person has not answered the Confirm card yet. End your turn and wait.",
        };
      }
      pendingConfirmations.delete(key);
      return {
        status: "cancelled",
        note: "The person did not confirm. Do not try again unless they ask.",
      };
    }
    const card = yield* tools.postCard(
      { threadId },
      {
        kind: "choice",
        title: confirmation.title.slice(0, 80),
        body: confirmation.body,
        fields: [],
        actions: [
          { id: CONFIRM_ACTION_ID, label: "Confirm", style: "primary" },
          { id: CANCEL_ACTION_ID, label: "Cancel", style: "secondary" },
        ],
      },
    );
    pendingConfirmations.set(key, MessageId.make(card.cardId));
    return {
      status: "needs-confirmation",
      cardId: card.cardId,
      note: "A Confirm card is in the chat. End your turn now with one short sentence. When the person taps Confirm you get a message; then call this tool again with exactly the same arguments.",
    };
  });

/** Readable "key: value" lines for a Confirm card. */
const describe = (input: Record<string, unknown>) =>
  Object.entries(input)
    .filter(([key, value]) => key !== "action" && value !== undefined)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n") || "No other details.";

const NOUNS: Record<AkeruSettingsToolId, string> = {
  ManageBots: "bot",
  ManageGroups: "group",
  ManageRoutines: "routine",
  ManageChannels: "channel",
  ConnectApp: "app",
  ManageSettings: "settings",
  ManageChat: "chat",
};

interface AkeruMcpTool {
  readonly name: string;
  readonly description: string;
  readonly schema: Schema.Top;
  readonly destructive?: boolean;
  readonly run: (
    tools: AkeruSettingsToolsShape,
    threadId: ThreadId,
    input: Record<string, unknown>,
  ) => Effect.Effect<unknown, AkeruSettingsToolError>;
}

const settingsTool = (toolId: AkeruSettingsToolId): AkeruMcpTool => ({
  name: toolId,
  description: AKERU_SETTINGS_TOOL_DESCRIPTIONS[toolId],
  schema: AkeruSettingsToolInputSchemas[toolId],
  destructive: toolId !== "ConnectApp",
  run: (tools, threadId, input) => {
    const execute = tools.runTool(toolId, input, { threadId });
    const approval = akeruSettingsToolApprovalClass(toolId, input);
    if (approval === "none") return execute;
    const action = typeof input.action === "string" ? input.action : "change";
    return confirmThen(
      tools,
      threadId,
      toolId,
      input,
      { title: `Confirm: ${action} ${NOUNS[toolId]}`, body: describe(input) },
      execute,
    );
  },
});

const cardLabel = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
const SendCardInput = Schema.Struct({
  kind: Schema.Literals(["email", "message", "event", "form", "choice", "note"]),
  title: cardLabel,
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
  fields: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
        label: cardLabel,
        value: Schema.String.check(Schema.isMaxLength(20_000)),
        multiline: Schema.optional(Schema.Boolean),
        editable: Schema.optional(Schema.Boolean),
        placeholder: Schema.optional(cardLabel),
      }),
    ).check(Schema.isMaxLength(12)),
  ),
  actions: Schema.Array(
    Schema.Struct({
      id: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
      label: cardLabel,
      style: Schema.optional(Schema.Literals(["primary", "secondary", "destructive"])),
      notifyBot: Schema.optional(Schema.Boolean),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  replacesCardId: Schema.optional(TrimmedNonEmptyString),
});
const decodeSendCard = Schema.decodeUnknownEffect(SendCardInput);
const decodeChatCard = Schema.decodeUnknownEffect(ChatCard);

export const AKERU_MCP_SEND_CARD_DESCRIPTION =
  "Show the user an interactive card they can review, edit, and act on with one tap, instead of asking in plain text: " +
  'an email draft (kind "email": fields to, cc, subject, multiline body; actions such as "Send email" and "Discard"), ' +
  'a chat message (kind "message"), a calendar event (kind "event"), a short form (kind "form"), or options (kind "choice", one action per option). ' +
  "It returns at once; do not do the action in this turn. When the user taps an action you get a new message with the final values. " +
  'Set notifyBot false on actions such as "Discard". Pass an earlier unanswered card\'s cardId as replacesCardId when revising it. ' +
  "Never use a card to collect secrets; use akeru_request_credential.";

const RoutineIdInput = TrimmedNonEmptyString;
const UpdateRoutineInput = Schema.Struct({
  ...AkeruCreateRoutineInput.fields,
  routineId: RoutineIdInput,
});
const DeleteRoutinesInput = Schema.Struct({
  routineIds: Schema.Array(RoutineIdInput).check(Schema.isMinLength(1)),
});
const decodeCreateRoutine = Schema.decodeUnknownEffect(AkeruCreateRoutineInput);
const decodeUpdateRoutine = Schema.decodeUnknownEffect(UpdateRoutineInput);
const decodeDeleteRoutines = Schema.decodeUnknownEffect(DeleteRoutinesInput);
const invalid = (cause: Schema.SchemaError) => toolError(`Invalid input: ${cause.message}`);

const routineConfirmation = (
  verb: string,
  input: typeof AkeruCreateRoutineInput.Type,
): Confirmation => ({
  title: `${verb} routine “${input.name}”?`,
  body: `Schedule: ${JSON.stringify(input.schedule)}\n\n${input.instructions}`,
});

export const AKERU_MCP_TOOLS: ReadonlyArray<AkeruMcpTool> = [
  ...AKERU_SETTINGS_TOOL_IDS.map(settingsTool),
  {
    name: AKERU_REQUEST_CREDENTIAL_TOOL_NAME,
    description: AKERU_REQUEST_CREDENTIAL_TOOL_DESCRIPTION,
    schema: AkeruRequestCredentialInput,
    run: (tools, threadId, input) => tools.requestCredential(input, { threadId }),
  },
  {
    name: "akeru_send_card",
    description: AKERU_MCP_SEND_CARD_DESCRIPTION,
    schema: SendCardInput,
    run: (tools, threadId, input) =>
      Effect.gen(function* () {
        const { replacesCardId, ...draft } = yield* decodeSendCard(input).pipe(
          Effect.mapError(invalid),
        );
        if (draft.actions.some((action) => action.id === CHAT_CARD_REPLACED_ACTION_ID)) {
          return yield* toolError("That action id is reserved.");
        }
        const card = yield* decodeChatCard({ ...draft, fields: draft.fields ?? [] }).pipe(
          Effect.mapError(invalid),
        );
        return yield* tools.postCard({ threadId }, card, replacesCardId);
      }),
  },
  {
    name: "akeru_list_routines",
    description:
      "List this bot's routines with their schedule, whether each is enabled, and its lifecycle. Use it before answering questions about routines.",
    schema: Schema.Struct({}),
    run: (tools, threadId) =>
      tools.routines.list(threadId).pipe(
        Effect.map((routines) => ({
          routines: routines.map((routine) => ({
            ...routine,
            schedule: JSON.stringify(routine.schedule),
          })),
        })),
      ),
  },
  {
    name: AKERU_CREATE_ROUTINE_TOOL_NAME,
    description:
      "Create a routine for recurring or one-time work in this chat. Put the timing only in schedule; instructions say what each run does. " +
      "Akeru posts a Confirm card; after the user taps Confirm, call again with exactly the same arguments.",
    schema: AkeruCreateRoutineInput,
    destructive: true,
    run: (tools, threadId, input) =>
      Effect.gen(function* () {
        const routine = yield* decodeCreateRoutine(input).pipe(Effect.mapError(invalid));
        return yield* confirmThen(
          tools,
          threadId,
          AKERU_CREATE_ROUTINE_TOOL_NAME,
          input,
          routineConfirmation("Create", routine),
          tools.routines.create(threadId, routine),
        );
      }),
  },
  {
    name: "akeru_update_routine",
    description:
      "Change one of this bot's routines. Call akeru_list_routines first and pass the routineId with the complete new details. " +
      "Akeru posts a Confirm card; after the user taps Confirm, call again with exactly the same arguments.",
    schema: UpdateRoutineInput,
    destructive: true,
    run: (tools, threadId, input) =>
      Effect.gen(function* () {
        const { routineId, ...routine } = yield* decodeUpdateRoutine(input).pipe(
          Effect.mapError(invalid),
        );
        return yield* confirmThen(
          tools,
          threadId,
          "akeru_update_routine",
          input,
          routineConfirmation("Change", routine),
          tools.routines.update(threadId, routineId, routine),
        );
      }),
  },
  {
    name: "akeru_delete_routines",
    description:
      "Delete routines owned by this bot by id from akeru_list_routines. " +
      "Akeru posts a Confirm card; after the user taps Confirm, call again with exactly the same arguments.",
    schema: DeleteRoutinesInput,
    destructive: true,
    run: (tools, threadId, input) =>
      Effect.gen(function* () {
        const { routineIds } = yield* decodeDeleteRoutines(input).pipe(Effect.mapError(invalid));
        return yield* confirmThen(
          tools,
          threadId,
          "akeru_delete_routines",
          input,
          { title: "Delete routines?", body: routineIds.join("\n") },
          tools.routines.delete(threadId, routineIds),
        );
      }),
  },
];

const textResult = (isError: boolean, value: unknown) =>
  new McpSchema.CallToolResult({
    isError,
    ...(typeof value === "object" && value !== null && !Array.isArray(value)
      ? { structuredContent: value as Record<string, unknown> }
      : {}),
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
  });

/** Mastra bots get these through the catalog and harness, so their MCP copies stay hidden. */
export const AKERU_MCP_TOOL_NAMES: ReadonlyArray<string> = AKERU_MCP_TOOLS.map((tool) => tool.name);

const registerAkeruTools = Effect.fn("McpAkeruTools.register")(function* () {
  const server = yield* McpServer.McpServer;
  for (const tool of AKERU_MCP_TOOLS) {
    yield* server.addTool({
      tool: new McpSchema.Tool({
        name: tool.name,
        description: tool.description,
        inputSchema: akeruToolJsonSchema(tool.schema) as ReturnType<typeof Tool.getJsonSchema>,
        annotations: {
          readOnlyHint: false,
          destructiveHint: tool.destructive ?? false,
          idempotentHint: false,
          openWorldHint: false,
        },
      }),
      annotations: Context.empty(),
      handle: (payload) =>
        Effect.withFiber((fiber) => {
          const invocation = Context.getUnsafe(
            fiber.context,
            McpInvocationContext.McpInvocationContext,
          );
          if (!invocation.capabilities.has("akeru")) {
            return Effect.succeed(textResult(true, "Akeru tools are not available in this chat."));
          }
          return readActiveAkeruSettingsTools().pipe(
            Effect.flatMap((tools) => tool.run(tools, invocation.threadId, withoutNulls(payload))),
            Effect.map((result) => textResult(false, result)),
            Effect.catchTag("AkeruSettingsToolError", (error) =>
              Effect.succeed(textResult(true, error.message)),
            ),
            Effect.catchDefect(() => Effect.succeed(textResult(true, "The tool failed."))),
          );
        }),
    });
  }
});

export const AkeruToolsRegistrationLive = Layer.effectDiscard(registerAkeruTools());
