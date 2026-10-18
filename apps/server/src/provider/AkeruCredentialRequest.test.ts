import {
  BotId,
  type ChatCard,
  type ChatCardValues,
  type CredentialTarget,
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  type OrchestrationCommand,
  ProjectId,
  ProviderInstanceId,
  type ServerSettings,
  type ServerSettingsPatch,
  ThreadId,
  chatCardReplyText,
} from "@akeru/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";

import {
  type CredentialSubmitDependencies,
  type CredentialWriterServices,
  credentialRequestCard,
  resolveCredentialTarget,
  submitCredential,
  validateCredentialValues,
  writeCredential,
} from "./AkeruCredentialRequest.ts";
import { withCardResponseClaim } from "../orchestration/cardResponseClaims.ts";

const botId = BotId.make("bot-1");
const projectId = ProjectId.make("project-1");
const threadId = ThreadId.make("thread-1");
const cardMessageId = MessageId.make("card-1");
const SECRET = "sk-very-secret-value-123";

/** Fake writers that keep what they were given, like a secret store would. */
function fakeWriters(overrides: Partial<CredentialWriterServices> = {}) {
  const stored: Array<{ readonly writer: string; readonly value: unknown }> = [];
  const patches: Array<ServerSettingsPatch> = [];
  let settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    sandbox: {
      ...DEFAULT_SERVER_SETTINGS.sandbox,
      providers: {
        ...DEFAULT_SERVER_SETTINGS.sandbox.providers,
        vercel: {
          environment: [
            { name: "VERCEL_TOKEN", value: "", sensitive: true, valueRedacted: true },
            { name: "OTHER", value: "keep", sensitive: false },
          ],
        },
      },
    },
  };
  const services: CredentialWriterServices = {
    connectVoice: (provider, apiKey) =>
      Effect.sync(() => stored.push({ writer: `voice:${provider}`, value: apiKey })),
    settings: {
      getSettings: Effect.sync(() => settings),
      updateSettings: (patch) =>
        Effect.sync(() => {
          patches.push(patch);
          settings = { ...settings, ...(patch as Partial<ServerSettings>) };
        }),
      providerInstances: (current) => ({
        codex: { driver: "codex" as never, config: {} },
        ...current.providerInstances,
      }),
    },
    configureComposio: (apiKey) =>
      Effect.sync(() => stored.push({ writer: "composio", value: apiKey })),
    connectChannel: (command) =>
      Effect.sync(() => stored.push({ writer: "channel", value: command })),
    connectSubscription: (provider, instanceId, apiKey) =>
      Effect.sync(() => {
        stored.push({ writer: `subscription:${provider}:${instanceId ?? ""}`, value: apiKey });
        return { status: "connected" };
      }),
    connectMailbox: (input) => Effect.sync(() => stored.push({ writer: "mailbox", value: input })),
    randomId: Effect.succeed("id-1"),
    ...overrides,
  };
  return { services, stored, patches };
}

const target = (value: CredentialTarget) => value;

describe("resolveCredentialTarget", () => {
  const context = { botId, projectId };

  it("builds each target kind and fills chat context", () => {
    expect(resolveCredentialTarget({ target: "voice", provider: "elevenlabs" }, context)).toEqual({
      target: { kind: "voice", provider: "elevenlabs" },
    });
    expect(resolveCredentialTarget({ target: "voice", provider: "xai" }, context)).toEqual({
      target: { kind: "voice", provider: "xai" },
    });
    expect(resolveCredentialTarget({ target: "sandbox", provider: "e2b" }, context)).toEqual({
      target: { kind: "sandbox", provider: "e2b" },
    });
    expect(resolveCredentialTarget({ target: "composio" }, context)).toEqual({
      target: { kind: "composio" },
    });
    expect(resolveCredentialTarget({ target: "channel", provider: "imessage" }, context)).toEqual({
      target: { kind: "channel", provider: "imessage", botId, projectId, mode: "hosted" },
    });
    expect(resolveCredentialTarget({ target: "mailbox" }, context)).toEqual({
      target: { kind: "mailbox", botId },
    });
    expect(
      resolveCredentialTarget(
        { target: "provider-env", instanceId: "claudeAgent", name: "ANTHROPIC_API_KEY" },
        context,
      ),
    ).toEqual({
      target: { kind: "provider-env", instanceId: "claudeAgent", name: "ANTHROPIC_API_KEY" },
    });
    expect(
      resolveCredentialTarget({ target: "subscription", provider: "opencode-go" }, context),
    ).toEqual({ target: { kind: "subscription", provider: "opencode-go" } });
  });

  it("explains what a request is missing", () => {
    expect(resolveCredentialTarget({ target: "voice" }, context)).toEqual({
      error: expect.stringContaining("openai, elevenlabs, cartesia, fish"),
    });
    expect(
      resolveCredentialTarget(
        { target: "channel", provider: "telegram" },
        { botId: null, projectId },
      ),
    ).toEqual({ error: expect.stringContaining("botId") });
    expect(resolveCredentialTarget({ target: "provider-env", name: "X" }, context)).toEqual({
      error: expect.stringContaining("instanceId"),
    });
  });
});

describe("credentialRequestCard", () => {
  it("derives masked fields from the target and never prefills a secret", () => {
    const card = credentialRequestCard({
      target: target({ kind: "mailbox", botId }),
      presets: { address: "me@example.com", imapHost: "imap.example.com", password: SECRET },
    });
    expect(card.kind).toBe("credential");
    expect(card.credential).toEqual({ kind: "mailbox", botId });
    expect(card.fields.find((field) => field.id === "password")).toEqual({
      id: "password",
      label: "App password",
      value: "",
      secret: true,
    });
    expect(card.fields.find((field) => field.id === "imapHost")?.value).toBe("imap.example.com");
    expect(JSON.stringify(card)).not.toContain(SECRET);
    expect(card.actions.map((action) => action.id)).toEqual(["save", "dismiss"]);
  });

  it("asks for every channel credential the connect command needs", () => {
    const card = credentialRequestCard({
      target: target({ kind: "channel", provider: "whatsapp", botId, projectId }),
    });
    expect(card.fields.map((field) => [field.id, field.secret === true])).toEqual([
      ["accessToken", true],
      ["appSecret", true],
      ["phoneNumberId", false],
      ["verifyToken", true],
    ]);
  });
});

describe("validateCredentialValues", () => {
  const voice = target({ kind: "voice", provider: "openai" });

  it("accepts trimmed values for known fields", () => {
    expect(validateCredentialValues(voice, { apiKey: ` ${SECRET} ` })).toEqual({
      values: { apiKey: SECRET },
    });
  });

  it("refuses unknown, missing, and multi-line values without echoing them", () => {
    const unknown = validateCredentialValues(voice, { apiKey: SECRET, extra: SECRET });
    const missing = validateCredentialValues(voice, {});
    const multiline = validateCredentialValues(voice, { apiKey: `${SECRET}\nmore` });
    expect(unknown).toEqual({ error: "This card does not have that field." });
    expect(missing).toEqual({ error: "Fill in API key." });
    expect(multiline).toEqual({ error: "API key must be on one line." });
    expect(JSON.stringify([unknown, missing, multiline])).not.toContain(SECRET);
  });

  it("allows optional fields to stay empty", () => {
    expect(
      validateCredentialValues(target({ kind: "sandbox", provider: "vercel" }), {
        VERCEL_TOKEN: SECRET,
      }),
    ).toEqual({ values: { VERCEL_TOKEN: SECRET } });
  });
});

describe("writeCredential", () => {
  it.effect("routes each target to the writer that owns it", () =>
    Effect.gen(function* () {
      const { services, stored, patches } = fakeWriters();
      yield* writeCredential(services, target({ kind: "voice", provider: "elevenlabs" }), {
        apiKey: SECRET,
      });
      yield* writeCredential(services, target({ kind: "composio" }), { apiKey: SECRET });
      yield* writeCredential(services, target({ kind: "subscription", provider: "xai" }), {
        apiKey: SECRET,
      });
      yield* writeCredential(services, target({ kind: "mailbox", botId }), {
        address: "me@example.com",
        password: SECRET,
        imapHost: "imap.example.com",
      });
      yield* writeCredential(
        services,
        target({ kind: "channel", provider: "telegram", botId, projectId }),
        { token: SECRET },
      );
      yield* writeCredential(services, target({ kind: "browserbase" }), { apiKey: SECRET });
      expect(stored).toEqual([
        { writer: "voice:elevenlabs", value: SECRET },
        { writer: "composio", value: SECRET },
        { writer: "subscription:xai:", value: SECRET },
        {
          writer: "mailbox",
          value: {
            host: "imap.example.com",
            port: 993,
            username: "me@example.com",
            password: SECRET,
            address: "me@example.com",
          },
        },
        {
          writer: "channel",
          value: {
            type: "channel.connect",
            commandId: "credential:channel:id-1",
            botId,
            targetProjectId: projectId,
            provider: "telegram",
            token: SECRET,
          },
        },
      ]);
      expect(patches).toEqual([{ browserProvider: { enabled: true, browserbaseApiKey: SECRET } }]);
    }),
  );

  it.effect("writes sandbox keys beside the provider's saved variables", () =>
    Effect.gen(function* () {
      const { services, patches } = fakeWriters();
      yield* writeCredential(services, target({ kind: "sandbox", provider: "vercel" }), {
        VERCEL_TOKEN: SECRET,
        VERCEL_TEAM_ID: "team",
      });
      expect(patches).toEqual([
        {
          sandbox: {
            providers: {
              vercel: {
                environment: [
                  { name: "OTHER", value: "keep", sensitive: false },
                  { name: "VERCEL_TOKEN", value: SECRET, sensitive: true },
                  { name: "VERCEL_TEAM_ID", value: "team", sensitive: false },
                ],
              },
            },
          },
        },
      ]);
    }),
  );

  it.effect("writes a provider variable as sensitive into the instance map", () =>
    Effect.gen(function* () {
      const { services, patches } = fakeWriters();
      yield* writeCredential(
        services,
        target({
          kind: "provider-env",
          instanceId: ProviderInstanceId.make("codex"),
          name: "OPENAI_API_KEY",
        }),
        { value: SECRET },
      );
      const instances = patches[0]?.providerInstances ?? {};
      expect(instances[ProviderInstanceId.make("codex")]?.environment).toEqual([
        { name: "OPENAI_API_KEY", value: SECRET, sensitive: true },
      ]);
    }),
  );

  it.effect("reports a failure without the value", () =>
    Effect.gen(function* () {
      const { services } = fakeWriters({
        connectSubscription: () => Effect.succeed({ status: "failed", error: "Key rejected." }),
        connectVoice: () => Effect.fail(new Error(`upstream echoed ${SECRET}`)),
        connectChannel: undefined,
        connectMailbox: undefined,
      });
      const failures = yield* Effect.all([
        writeCredential(services, target({ kind: "subscription", provider: "xai" }), {
          apiKey: SECRET,
        }).pipe(Effect.flip),
        writeCredential(services, target({ kind: "voice", provider: "openai" }), {
          apiKey: SECRET,
        }).pipe(Effect.flip),
        writeCredential(
          services,
          target({ kind: "channel", provider: "slack", botId, projectId }),
          { botToken: SECRET, appToken: SECRET },
        ).pipe(Effect.flip),
        writeCredential(services, target({ kind: "mailbox", botId: null }), {
          address: "a@b.c",
          password: SECRET,
          imapHost: "imap.b.c",
        }).pipe(Effect.flip),
      ]);
      expect(failures.map((failure) => failure.reason)).toEqual([
        "Key rejected.",
        "Akeru could not save the OpenAI voice key. Try again.",
        "Only the environment host can connect channels.",
        "Email inboxes cannot be connected on this server.",
      ]);
      expect(JSON.stringify(failures)).not.toContain(SECRET);
    }),
  );
});

function submitHarness(input: {
  readonly card?: ChatCard;
  readonly answered?: boolean;
  readonly writers?: Partial<CredentialWriterServices>;
  readonly dispatchFails?: (command: OrchestrationCommand) => boolean;
}) {
  const commands: Array<OrchestrationCommand> = [];
  const writers = fakeWriters(input.writers);
  const card =
    input.card ??
    credentialRequestCard({ target: target({ kind: "voice", provider: "elevenlabs" }) });
  const deps: CredentialSubmitDependencies = {
    readMessage: (messageId) =>
      Effect.succeed(
        messageId === cardMessageId
          ? Option.some({
              threadId,
              respondingBotId: botId,
              card,
              cardResponse: input.answered
                ? { actionId: "save", values: {}, respondedAt: "2026-10-16T00:00:00.000Z" }
                : null,
            })
          : Option.none(),
      ),
    readThread: () =>
      Effect.succeed(
        Option.some({
          runtimeMode: "approval-required" as const,
          interactionMode: "default" as const,
          groupId: null,
          archivedAt: null,
        }),
      ),
    dispatch: (command) =>
      input.dispatchFails?.(command)
        ? Effect.fail(new Error("refused"))
        : Effect.sync(() => commands.push(command)),
    writers: writers.services,
    nowIso: Effect.succeed("2026-10-16T12:00:00.000Z"),
  };
  return { deps, commands, stored: writers.stored };
}

const actor = { personId: "session-1" as never, displayName: "Leo", canManageGroups: true };

describe("submitCredential", () => {
  it.effect("saves, answers the card with the outcome only, and wakes the bot", () =>
    Effect.gen(function* () {
      const test = submitHarness({});
      const outcome = yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      );
      expect(outcome).toEqual({ status: "saved", message: "Saved the ElevenLabs voice key." });
      expect(test.stored).toEqual([{ writer: "voice:elevenlabs", value: SECRET }]);
      expect(test.commands).toHaveLength(1);
      const command = test.commands[0];
      if (command?.type !== "thread.turn.start") throw new Error("expected a turn start");
      expect(command.message.text).toBe("Saved the ElevenLabs voice key.");
      expect(command.message.cardReply?.values).toEqual({
        status: "saved",
        message: "Saved the ElevenLabs voice key.",
      });
      expect(command.senderPersonId).toBe("session-1");
      // The model sees only the decider's reply text, built from the outcome values.
      const card = command.message.cardReply!.card;
      const action = card.actions.find((entry) => entry.id === "save")!;
      expect(
        chatCardReplyText(
          card,
          action,
          command.message.cardReply!.values as ChatCardValues,
          cardMessageId,
        ),
      ).toBe(
        "Saved the ElevenLabs voice key.\n\nThis answers your “Connect ElevenLabs voice key” card (cardId card-1).",
      );
      expect(JSON.stringify(test.commands)).not.toContain(SECRET);
    }),
  );

  it.effect("records a writer failure on the card and tells the bot why, without values", () =>
    Effect.gen(function* () {
      const test = submitHarness({
        writers: { connectVoice: () => Effect.fail(new Error(SECRET)) },
      });
      const outcome = yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      );
      expect(outcome.status).toBe("failed");
      expect(outcome.message).toBe(
        "Couldn't save the ElevenLabs voice key: Akeru could not save the ElevenLabs voice key. Try again.",
      );
      expect(JSON.stringify([outcome, test.commands])).not.toContain(SECRET);
    }),
  );

  it.effect("still closes the card when the bot cannot be woken", () =>
    Effect.gen(function* () {
      const test = submitHarness({
        dispatchFails: (command) => command.type === "thread.turn.start",
      });
      yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      );
      expect(test.commands).toEqual([
        expect.objectContaining({
          type: "thread.card.respond",
          messageId: cardMessageId,
          actionId: "save",
          values: { status: "saved", message: "Saved the ElevenLabs voice key." },
        }),
      ]);
    }),
  );

  it.effect("fails instead of claiming success when neither the wake nor the record lands", () =>
    Effect.gen(function* () {
      let wakeAttempts = 0;
      const test = submitHarness({
        dispatchFails: (command) => {
          if (command.type === "thread.turn.start") wakeAttempts += 1;
          return true;
        },
      });
      const error = yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      ).pipe(Effect.flip);
      expect(error.message).toBe(
        "Saved the ElevenLabs voice key. Akeru could not update this chat, so the bot was not told. Try again.",
      );
      // One retry rides out a transient failure before the card is recorded instead.
      expect(wakeAttempts).toBe(2);
      expect(JSON.stringify(error)).not.toContain(SECRET);
    }),
  );

  it.effect("wakes the bot when a retry of a transient wake failure lands", () =>
    Effect.gen(function* () {
      let failed = false;
      const test = submitHarness({
        dispatchFails: (command) => {
          if (command.type !== "thread.turn.start" || failed) return false;
          failed = true;
          return true;
        },
      });
      yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      );
      expect(test.commands.map((command) => command.type)).toEqual(["thread.turn.start"]);
    }),
  );

  it.effect("holds the card from the first read, so a second answer cannot land mid-save", () =>
    Effect.gen(function* () {
      const writeStarted = yield* Deferred.make<void>();
      const releaseWrite = yield* Deferred.make<void>();
      const test = submitHarness({
        writers: {
          connectVoice: () =>
            Deferred.succeed(writeStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseWrite)),
            ),
        },
      });
      const first = yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      ).pipe(Effect.forkChild);
      yield* Deferred.await(writeStarted);

      const second = yield* submitCredential(
        test.deps,
        { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
        actor,
      ).pipe(Effect.flip);
      expect(second.message).toBe("This card is already being answered.");
      // A "Not now" from another device takes the same claim and is refused too.
      const dismissal = yield* withCardResponseClaim(
        String(cardMessageId),
        () => "busy" as const,
        Effect.succeed("dismissed" as const),
      ).pipe(Effect.flip);
      expect(dismissal).toBe("busy");

      yield* Deferred.succeed(releaseWrite, undefined);
      expect((yield* Fiber.join(first)).status).toBe("saved");
      // Once the save lands the claim is released.
      expect(
        yield* withCardResponseClaim(String(cardMessageId), () => "busy", Effect.succeed("free")),
      ).toBe("free");
    }),
  );

  it.effect("refuses without saving when the card cannot take the values", () =>
    Effect.gen(function* () {
      const answered = submitHarness({ answered: true });
      const notCredential = submitHarness({
        card: {
          kind: "form",
          title: "Form",
          fields: [{ id: "apiKey", label: "Key", value: "" }],
          actions: [{ id: "save", label: "Save" }],
        },
      });
      const missing = submitHarness({});
      const errors = yield* Effect.all([
        submitCredential(
          answered.deps,
          { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
          actor,
        ).pipe(Effect.flip),
        submitCredential(
          notCredential.deps,
          { threadId, messageId: cardMessageId, values: { apiKey: SECRET } },
          actor,
        ).pipe(Effect.flip),
        submitCredential(
          missing.deps,
          { threadId: ThreadId.make("other"), messageId: cardMessageId, values: {} },
          actor,
        ).pipe(Effect.flip),
        submitCredential(
          missing.deps,
          { threadId, messageId: cardMessageId, values: {} },
          actor,
        ).pipe(Effect.flip),
      ]);
      expect(errors.map((error) => error.message)).toEqual([
        "This card was already answered.",
        "This card is no longer in the chat.",
        "This card is no longer in the chat.",
        "Fill in API key.",
      ]);
      expect([...answered.stored, ...notCredential.stored, ...missing.stored]).toEqual([]);
      expect([...answered.commands, ...notCredential.commands, ...missing.commands]).toEqual([]);
    }),
  );
});
