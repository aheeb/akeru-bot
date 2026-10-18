import {
  type BotId,
  type ChatCard,
  type ChatCardField,
  type ClientOrchestrationCommand,
  CommandId,
  CREDENTIAL_CARD_DISMISS_ACTION_ID,
  CREDENTIAL_CARD_SAVE_ACTION_ID,
  CREDENTIAL_CHANNEL_PROVIDERS,
  CREDENTIAL_SANDBOX_PROVIDERS,
  CredentialSubmitError,
  type CredentialSubmitInput,
  type CredentialSubmitOutcome,
  CredentialTarget,
  type MessageId,
  MessageId as MessageIdSchema,
  type OrchestrationCommand,
  type OrchestrationThreadShell,
  type ProjectId,
  type ProviderInstanceConfig,
  type ProviderInstanceEnvironmentVariable,
  SANDBOX_PROVIDER_CREDENTIALS,
  type ServerSettings,
  type ServerSettingsPatch,
  SubscriptionProviderId,
  type ThreadId,
  TrimmedNonEmptyString,
  VOICE_API_PROVIDERS,
  type VoiceApiProvider,
  BotId as BotIdSchema,
  credentialCardOutcomeValues,
  credentialTargetLabel,
} from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  applyAuthenticatedCommandActor,
  type AuthenticatedCommandActor,
} from "../orchestration/AuthenticatedCommand.ts";
import { withCardResponseClaim } from "../orchestration/cardResponseClaims.ts";

/**
 * Secure credential requests: the bot posts a `credential` card with
 * `akeru_request_credential`, the person types into masked fields, and the
 * client sends the values with `credential.submit`. This module builds the card
 * from a typed target, validates a submission, hands the values to the writer
 * that owns that secret, and wakes the bot with only "Saved …" or the failure
 * reason. Values never reach the model, a chat message, an event, or a log.
 * See docs/internals/credential-requests.md.
 */

export const AKERU_REQUEST_CREDENTIAL_TOOL_NAME = "akeru_request_credential";

const ShortText = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

/** Bot-facing tool input. Flat so strict providers can fill it; resolved into a `CredentialTarget`. */
export const AkeruRequestCredentialInput = Schema.Struct({
  target: Schema.Literals([
    "voice",
    "sandbox",
    "browserbase",
    "composio",
    "channel",
    "mailbox",
    "provider-env",
    "subscription",
  ]),
  /** voice, sandbox, channel, or subscription provider id. */
  provider: Schema.optional(TrimmedNonEmptyString),
  /** provider-env and subscription: the provider instance. */
  instanceId: Schema.optional(TrimmedNonEmptyString),
  /** provider-env: the environment variable name. */
  name: Schema.optional(TrimmedNonEmptyString),
  /** iMessage channels: hosted (Photon) or self-hosted (BlueBubbles). */
  mode: Schema.optional(Schema.Literals(["hosted", "self-hosted"])),
  /** channel: the bot to connect. Defaults to you. */
  botId: Schema.optional(BotIdSchema),
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  /** One or two sentences on why the key is needed and where to find it. */
  explanation: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(600))),
  /** mailbox: known IMAP details to prefill. Never a password. */
  mailbox: Schema.optional(
    Schema.Struct({
      address: Schema.optional(ShortText),
      username: Schema.optional(ShortText),
      imapHost: Schema.optional(ShortText),
      imapPort: Schema.optional(ShortText),
    }),
  ),
  /** The cardId of an earlier unanswered credential card this one replaces. */
  replacesCardId: Schema.optional(TrimmedNonEmptyString),
});
export type AkeruRequestCredentialInput = typeof AkeruRequestCredentialInput.Type;

export const AKERU_REQUEST_CREDENTIAL_TOOL_DESCRIPTION =
  "Ask the user for a secret, such as an API key, bot token, or email password, with a secure card. " +
  "They type it into masked fields and tap Save; Akeru stores it where it belongs. " +
  "You never see the value: a new message tells you it was saved or why it failed. " +
  "Use this whenever setup needs a key. Never ask for secrets in chat and never send the user to Settings. " +
  "target: voice (provider openai|elevenlabs|cartesia|fish|xai|openrouter); sandbox (provider e2b|daytona|vercel|upstash|ascii|railway|tenki); " +
  "browserbase; composio; channel (provider telegram|slack|discord|whatsapp|imessage, mode hosted|self-hosted for iMessage, connects you unless botId is set); " +
  "mailbox (an email inbox for email routines; prefill address and IMAP host, such as imap.gmail.com, and say an app password is needed); provider-env (instanceId and name); " +
  "subscription (provider anthropic|openai-codex|xai|kimi-for-coding|opencode-go, optional instanceId). " +
  "After it returns, end your turn with one short sentence.";

const decodeTarget = Schema.decodeUnknownOption(CredentialTarget);
const isVoiceProvider = (value: string): value is VoiceApiProvider =>
  (VOICE_API_PROVIDERS as ReadonlyArray<string>).includes(value);
const isSubscriptionProvider = Schema.is(SubscriptionProviderId);

/** Turns tool input into a typed target, or explains what is missing. */
export function resolveCredentialTarget(
  input: AkeruRequestCredentialInput,
  context: { readonly botId: BotId | null; readonly projectId: ProjectId },
): { readonly target: CredentialTarget } | { readonly error: string } {
  const need = (field: string, options?: ReadonlyArray<string>) => ({
    error: `target "${input.target}" needs ${field}${options ? ` (one of ${options.join(", ")})` : ""}.`,
  });
  const decoded = (candidate: unknown) => {
    const target = decodeTarget(candidate);
    return Option.isSome(target)
      ? { target: target.value }
      : { error: `That ${input.target} credential request is not valid.` };
  };
  switch (input.target) {
    case "voice":
      return input.provider && isVoiceProvider(input.provider)
        ? decoded({ kind: "voice", provider: input.provider })
        : need("provider", VOICE_API_PROVIDERS);
    case "sandbox":
      return input.provider &&
        (CREDENTIAL_SANDBOX_PROVIDERS as ReadonlyArray<string>).includes(input.provider)
        ? decoded({ kind: "sandbox", provider: input.provider })
        : need("provider", CREDENTIAL_SANDBOX_PROVIDERS);
    case "browserbase":
    case "composio":
      return decoded({ kind: input.target });
    case "channel": {
      if (
        !input.provider ||
        !(CREDENTIAL_CHANNEL_PROVIDERS as ReadonlyArray<string>).includes(input.provider)
      ) {
        return need("provider", CREDENTIAL_CHANNEL_PROVIDERS);
      }
      const botId = input.botId ?? context.botId;
      if (!botId) return need("botId");
      return decoded({
        kind: "channel",
        provider: input.provider,
        botId,
        projectId: context.projectId,
        ...(input.provider === "imessage" ? { mode: input.mode ?? "hosted" } : {}),
      });
    }
    case "mailbox":
      return decoded({ kind: "mailbox", botId: context.botId });
    case "provider-env":
      if (!input.instanceId) return need("instanceId");
      if (!input.name) return need("name");
      return decoded({ kind: "provider-env", instanceId: input.instanceId, name: input.name });
    case "subscription":
      return input.provider && isSubscriptionProvider(input.provider)
        ? decoded({
            kind: "subscription",
            provider: input.provider,
            ...(input.instanceId ? { instanceId: input.instanceId } : {}),
          })
        : need("provider", SubscriptionProviderId.literals);
  }
}

interface FieldSpec {
  readonly id: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly optional?: boolean;
}

const MAILBOX_FIELDS: ReadonlyArray<FieldSpec> = [
  { id: "address", label: "Email address" },
  { id: "username", label: "Username", optional: true },
  { id: "password", label: "App password", secret: true },
  { id: "imapHost", label: "IMAP host" },
  { id: "imapPort", label: "IMAP port", optional: true },
];

/** The fields a target needs. The server derives them; a bot cannot choose what is masked. */
export function credentialFieldSpecs(target: CredentialTarget): ReadonlyArray<FieldSpec> {
  switch (target.kind) {
    case "voice":
    case "browserbase":
    case "composio":
    case "subscription":
      return [{ id: "apiKey", label: "API key", secret: true }];
    case "sandbox":
      return SANDBOX_PROVIDER_CREDENTIALS[target.provider].map((variable) => ({
        id: variable.name,
        label: variable.name,
        secret: variable.sensitive,
        optional: !variable.sensitive,
      }));
    case "provider-env":
      return [{ id: "value", label: target.name, secret: true }];
    case "mailbox":
      return MAILBOX_FIELDS;
    case "channel":
      switch (target.provider) {
        case "telegram":
          return [{ id: "token", label: "Bot token", secret: true }];
        case "slack":
          return [
            { id: "botToken", label: "Bot token", secret: true },
            { id: "appToken", label: "App token", secret: true },
          ];
        case "discord":
          return [
            { id: "botToken", label: "Bot token", secret: true },
            { id: "applicationId", label: "Application ID" },
            { id: "publicKey", label: "Public key" },
          ];
        case "whatsapp":
          return [
            { id: "accessToken", label: "Access token", secret: true },
            { id: "appSecret", label: "App secret", secret: true },
            { id: "phoneNumberId", label: "Phone number ID" },
            { id: "verifyToken", label: "Verify token", secret: true },
          ];
        case "imessage":
          return target.mode === "self-hosted"
            ? [
                { id: "serverUrl", label: "Server URL" },
                { id: "apiKey", label: "Password", secret: true },
                { id: "phone", label: "Phone", optional: true },
              ]
            : [
                { id: "projectId", label: "Project ID" },
                { id: "projectSecret", label: "Project secret", secret: true },
              ];
      }
  }
}

/** The card a credential request posts. Secret fields always start empty. */
export function credentialRequestCard(input: {
  readonly target: CredentialTarget;
  readonly title?: string | undefined;
  readonly explanation?: string | undefined;
  readonly presets?: Readonly<Record<string, string | undefined>> | undefined;
}): ChatCard {
  const label = credentialTargetLabel(input.target);
  const fields: Array<ChatCardField> = credentialFieldSpecs(input.target).map((spec) => {
    const preset = spec.secret ? undefined : input.presets?.[spec.id]?.trim();
    return {
      id: spec.id,
      label: spec.label,
      value: preset ?? "",
      ...(spec.secret ? { secret: true } : {}),
      ...(spec.optional ? { placeholder: "Optional" } : {}),
    };
  });
  return {
    kind: "credential",
    title: input.title ?? `Connect ${label}`.slice(0, 80),
    body:
      input.explanation ??
      `Your ${label} is saved on this computer. It never appears in the chat, and the bot never sees it.`,
    fields,
    actions: [
      { id: CREDENTIAL_CARD_SAVE_ACTION_ID, label: "Save", style: "primary" },
      {
        id: CREDENTIAL_CARD_DISMISS_ACTION_ID,
        label: "Not now",
        style: "secondary",
        notifyBot: false,
      },
    ],
    credential: input.target,
  };
}

/**
 * Checks a submission against the target's fields: no unknown fields, every
 * required one present, single-line values. Messages name the field, never a value.
 */
export function validateCredentialValues(
  target: CredentialTarget,
  values: Readonly<Record<string, string>>,
): { readonly values: Readonly<Record<string, string>> } | { readonly error: string } {
  const specs = credentialFieldSpecs(target);
  const known = new Set(specs.map((spec) => spec.id));
  for (const key of Object.keys(values)) {
    if (!known.has(key)) return { error: "This card does not have that field." };
  }
  const clean: Record<string, string> = {};
  for (const spec of specs) {
    const value = values[spec.id]?.trim() ?? "";
    if (value.length === 0) {
      if (spec.optional) continue;
      return { error: `Fill in ${spec.label}.` };
    }
    if (/[\r\n]/.test(value)) return { error: `${spec.label} must be on one line.` };
    clean[spec.id] = value;
  }
  return { values: clean };
}

/** A writer failure with a message that is safe to show and to give the bot. */
export class CredentialWriteFailure extends Schema.TaggedErrorClass<CredentialWriteFailure>()(
  "CredentialWriteFailure",
  { reason: TrimmedNonEmptyString },
) {}

/** What the mailbox service's `connectMailbox` takes. */
export interface MailboxCredentialInput {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly password: string;
  readonly address: string;
}

type ChannelConnectCommand = Extract<ClientOrchestrationCommand, { type: "channel.connect" }>;
type Fallible = Effect.Effect<unknown, unknown>;

/** The existing writers credential cards route to. Each owns its secret storage. */
export interface CredentialWriterServices {
  readonly connectVoice: (provider: VoiceApiProvider, apiKey: string) => Fallible;
  readonly settings: {
    readonly getSettings: Effect.Effect<ServerSettings, unknown>;
    readonly updateSettings: (patch: ServerSettingsPatch) => Fallible;
    /** Every provider instance, including built-in ones not yet saved in settings. */
    readonly providerInstances: (
      settings: ServerSettings,
    ) => Readonly<Record<string, ProviderInstanceConfig>>;
  };
  readonly configureComposio: (apiKey: string) => Fallible;
  /** Absent when this client may not manage channels. */
  readonly connectChannel?: ((command: ChannelConnectCommand) => Fallible) | undefined;
  readonly connectSubscription: (
    provider: SubscriptionProviderId,
    instanceId: string | undefined,
    apiKey: string,
  ) => Effect.Effect<{ readonly status: string; readonly error?: string }, unknown>;
  /** The mailbox service's connect; absent when email routines are unavailable. */
  readonly connectMailbox?: ((input: MailboxCredentialInput) => Fallible) | undefined;
  readonly randomId: Effect.Effect<string>;
}

const safeReason = (error: unknown, fallback: string): string => {
  // Only typed errors whose messages are fixed text may pass through.
  if (typeof error === "object" && error !== null && "_tag" in error) {
    if (error._tag === "ComposioOperationError" && "message" in error) {
      return String(error.message);
    }
    if (error._tag === "OrchestrationDispatchCommandError" && "message" in error) {
      return String(error.message);
    }
    // The mailbox service never puts the password in its messages.
    if (error._tag === "RoutineMailboxError" && "message" in error) {
      return String(error.message);
    }
  }
  return fallback;
};

const fail = (reason: string) => Effect.fail(new CredentialWriteFailure({ reason }));

const replaceVariable = (
  environment: ReadonlyArray<ProviderInstanceEnvironmentVariable>,
  next: ReadonlyArray<ProviderInstanceEnvironmentVariable>,
): Array<ProviderInstanceEnvironmentVariable> => {
  const names = new Set(next.map((variable) => variable.name));
  return [...environment.filter((variable) => !names.has(variable.name)), ...next];
};

const parsePort = (value: string | undefined, fallback: number) => {
  const port = Number(value ?? fallback);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
};

/** Saves validated values with the writer that owns the target. */
export const writeCredential = Effect.fn("writeCredential")(function* (
  services: CredentialWriterServices,
  target: CredentialTarget,
  values: Readonly<Record<string, string>>,
) {
  const label = credentialTargetLabel(target);
  const generic = `Akeru could not save the ${label}. Try again.`;
  const guard = <A, E>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.mapError(
        (error) => new CredentialWriteFailure({ reason: safeReason(error, generic) }),
      ),
    );
  const value = (id: string) => values[id] ?? "";
  switch (target.kind) {
    case "voice":
      return yield* guard(services.connectVoice(target.provider, value("apiKey")));
    case "composio":
      return yield* guard(services.configureComposio(value("apiKey")));
    case "browserbase":
      return yield* guard(
        services.settings.updateSettings({
          browserProvider: { enabled: true, browserbaseApiKey: value("apiKey") },
        }),
      );
    case "sandbox": {
      const settings = yield* guard(services.settings.getSettings);
      const next = SANDBOX_PROVIDER_CREDENTIALS[target.provider].flatMap((variable) =>
        values[variable.name] === undefined
          ? []
          : [{ name: variable.name, value: value(variable.name), sensitive: variable.sensitive }],
      );
      const environment = replaceVariable(
        settings.sandbox.providers[target.provider].environment,
        next,
      );
      return yield* guard(
        services.settings.updateSettings({
          sandbox: { providers: { [target.provider]: { environment } } },
        }),
      );
    }
    case "provider-env": {
      const settings = yield* guard(services.settings.getSettings);
      const instances = services.settings.providerInstances(settings);
      const instance = instances[target.instanceId];
      if (!instance) return yield* fail(`There is no provider named ${target.instanceId}.`);
      const environment = replaceVariable(instance.environment ?? [], [
        { name: target.name, value: value("value"), sensitive: true },
      ]);
      return yield* guard(
        services.settings.updateSettings({
          providerInstances: {
            ...settings.providerInstances,
            [target.instanceId]: { ...instance, environment },
          },
        }),
      );
    }
    case "subscription": {
      const result = yield* guard(
        services.connectSubscription(target.provider, target.instanceId, value("apiKey")),
      );
      if (result.status === "failed") {
        return yield* fail(result.error?.trim() || generic);
      }
      return;
    }
    case "mailbox": {
      if (!services.connectMailbox) {
        return yield* fail("Email inboxes cannot be connected on this server.");
      }
      const port = parsePort(values.imapPort, 993);
      if (port === null) return yield* fail("The IMAP port must be a number.");
      return yield* guard(
        services.connectMailbox({
          host: value("imapHost"),
          port,
          username: values.username ?? value("address"),
          password: value("password"),
          address: value("address"),
        }),
      );
    }
    case "channel": {
      if (!services.connectChannel) {
        return yield* fail("Only the environment host can connect channels.");
      }
      const base = {
        type: "channel.connect" as const,
        commandId: CommandId.make(`credential:channel:${yield* services.randomId}`),
        botId: target.botId,
        targetProjectId: target.projectId,
      };
      const command: ChannelConnectCommand =
        target.provider === "telegram"
          ? { ...base, provider: "telegram", token: value("token") }
          : target.provider === "slack"
            ? {
                ...base,
                provider: "slack",
                botToken: value("botToken"),
                appToken: value("appToken"),
              }
            : target.provider === "discord"
              ? {
                  ...base,
                  provider: "discord",
                  botToken: value("botToken"),
                  applicationId: value("applicationId"),
                  publicKey: value("publicKey"),
                }
              : target.provider === "whatsapp"
                ? {
                    ...base,
                    provider: "whatsapp",
                    accessToken: value("accessToken"),
                    appSecret: value("appSecret"),
                    phoneNumberId: value("phoneNumberId"),
                    verifyToken: value("verifyToken"),
                  }
                : target.mode === "self-hosted"
                  ? {
                      ...base,
                      provider: "imessage",
                      mode: "self-hosted",
                      serverUrl: value("serverUrl"),
                      apiKey: value("apiKey"),
                      ...(values.phone ? { phone: values.phone } : {}),
                    }
                  : {
                      ...base,
                      provider: "imessage",
                      mode: "hosted",
                      projectId: value("projectId"),
                      projectSecret: value("projectSecret"),
                    };
      return yield* guard(services.connectChannel(command));
    }
  }
});

export interface CredentialSubmitDependencies {
  readonly readMessage: (messageId: MessageId) => Effect.Effect<
    Option.Option<{
      readonly threadId: ThreadId;
      readonly respondingBotId?: BotId | null | undefined;
      readonly card?: ChatCard | null | undefined;
      readonly cardResponse?: unknown;
    }>,
    unknown
  >;
  readonly readThread: (
    threadId: ThreadId,
  ) => Effect.Effect<
    Option.Option<
      Pick<OrchestrationThreadShell, "runtimeMode" | "interactionMode" | "groupId" | "archivedAt">
    >,
    unknown
  >;
  readonly dispatch: (command: OrchestrationCommand) => Effect.Effect<unknown, unknown>;
  readonly writers: CredentialWriterServices;
  readonly nowIso: Effect.Effect<string>;
}

const submitError = (message: string) => new CredentialSubmitError({ message });

/**
 * Saves a credential card's values and wakes the bot with the outcome. Fails
 * without saving when the card cannot take the submission; a writer failure is
 * recorded on the card as `failed` and told to the bot, never the values.
 *
 * The card is claimed before it is read and held until the outcome lands, so a
 * double tap, a second device, or a "Not now" on another device cannot answer
 * it between the checks and the write.
 */
export const submitCredential = Effect.fn("submitCredential")(function* (
  deps: CredentialSubmitDependencies,
  input: CredentialSubmitInput,
  actor: AuthenticatedCommandActor | undefined,
) {
  return yield* withCardResponseClaim(
    String(input.messageId),
    () => submitError("This card is already being answered."),
    saveClaimedCredential(deps, input, actor),
  );
});

const saveClaimedCredential = Effect.fn("saveClaimedCredential")(function* (
  deps: CredentialSubmitDependencies,
  input: CredentialSubmitInput,
  actor: AuthenticatedCommandActor | undefined,
) {
  const row = Option.getOrUndefined(
    yield* deps
      .readMessage(input.messageId)
      .pipe(Effect.mapError(() => submitError("This card could not be loaded. Try again."))),
  );
  const card = row?.card ?? undefined;
  if (!row || row.threadId !== input.threadId || card?.kind !== "credential" || !card.credential) {
    return yield* submitError("This card is no longer in the chat.");
  }
  if (row.cardResponse) return yield* submitError("This card was already answered.");
  const thread = Option.getOrUndefined(
    yield* deps
      .readThread(input.threadId)
      .pipe(Effect.mapError(() => submitError("This chat could not be loaded. Try again."))),
  );
  if (!thread || thread.archivedAt !== null) {
    return yield* submitError("This chat is no longer available.");
  }
  const target = card.credential;
  const validated = validateCredentialValues(target, input.values);
  if ("error" in validated) return yield* submitError(validated.error);

  const key = String(input.messageId);
  const label = credentialTargetLabel(target);
  const outcome: CredentialSubmitOutcome = yield* writeCredential(
    deps.writers,
    target,
    validated.values,
  ).pipe(
    Effect.as({
      status: "saved" as const,
      message:
        target.kind === "channel" || target.kind === "mailbox"
          ? `Connected the ${label}.`
          : `Saved the ${label}.`,
    }),
    Effect.catchTag("CredentialWriteFailure", (failure) =>
      Effect.succeed({
        status: "failed" as const,
        message: `Couldn't save the ${label}: ${failure.reason}`,
      }),
    ),
    Effect.catchDefect(() =>
      Effect.succeed({
        status: "failed" as const,
        message: `Couldn't save the ${label}. Try again.`,
      }),
    ),
  );
  yield* Effect.logInfo("credential card submitted", {
    targetKind: target.kind,
    status: outcome.status,
  });

  const createdAt = yield* deps.nowIso;
  const values = credentialCardOutcomeValues(outcome);
  const wake: OrchestrationCommand = {
    type: "thread.turn.start",
    commandId: CommandId.make(`credential:reply:${key}`),
    threadId: input.threadId,
    message: {
      messageId: MessageIdSchema.make(`credential-reply-${key}`),
      role: "user",
      text: outcome.message,
      attachments: [],
      cardReply: {
        messageId: input.messageId,
        actionId: CREDENTIAL_CARD_SAVE_ACTION_ID,
        values,
        card,
      },
    },
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    ...(thread.groupId != null && row.respondingBotId
      ? { respondingBotId: row.respondingBotId }
      : {}),
    createdAt,
  };
  const record: OrchestrationCommand = {
    type: "thread.card.respond",
    commandId: CommandId.make(`credential:record:${key}`),
    threadId: input.threadId,
    messageId: input.messageId,
    actionId: CREDENTIAL_CARD_SAVE_ACTION_ID,
    values,
    ...(actor ? { personId: actor.personId } : {}),
    createdAt,
  };
  // The answer and the wake land together; a failed write leaves no receipt, so
  // one retry rides out a transient failure. If the bot still cannot be woken,
  // the card records the outcome so no device offers it again. When neither
  // lands, the person hears so instead of a success the chat never shows.
  const recorded = yield* Effect.suspend(() =>
    deps.dispatch(actor ? applyAuthenticatedCommandActor(wake, actor) : wake),
  ).pipe(
    Effect.retry({ times: 1 }),
    Effect.as(true),
    Effect.catch(() =>
      Effect.logWarning("credential card wake was not dispatched", {
        targetKind: target.kind,
      }).pipe(
        Effect.andThen(deps.dispatch(record)),
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      ),
    ),
  );
  if (!recorded) {
    yield* Effect.logWarning("credential card outcome was not recorded", {
      targetKind: target.kind,
      status: outcome.status,
    });
    return yield* submitError(
      outcome.status === "saved"
        ? `${outcome.message} Akeru could not update this chat, so the bot was not told. Try again.`
        : `${outcome.message} Akeru could not update this chat either.`,
    );
  }
  return outcome;
});
