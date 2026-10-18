import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AKERU_SETTINGS_TOOL_IDS,
  type ChatCard,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/unstable/ai";

import {
  activateAkeruSettingsTools,
  type AkeruSettingsToolsShape,
} from "../provider/AkeruSettingsTools.ts";
import { AKERU_MCP_TOOL_NAMES } from "./McpAkeruTools.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as PreviewAutomationBroker from "./PreviewAutomationBroker.ts";

const threadId = ThreadId.make("thread-akeru-tools");
const invocation = {
  environmentId: EnvironmentId.make("environment-akeru-tools"),
  threadId,
  providerSessionId: "provider-session-akeru-tools",
  providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  capabilities: new Set(["akeru"] as const),
  issuedAt: 1,
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});
const TestLayer = McpHttpServer.PreviewToolkitRegistrationLive.pipe(
  Layer.provideMerge(McpServer.McpServer.layer),
  Layer.provideMerge(PreviewAutomationBroker.layer.pipe(Layer.provide(NodeServices.layer))),
);

/** A fake settings runtime that records what the MCP tools ask of it. */
function fakeTools() {
  const ran: Array<{ readonly toolId: string; readonly input: unknown }> = [];
  const cards: Array<ChatCard> = [];
  const answers = new Map<string, string | null>();
  const routines: Array<string> = [];
  const tools: AkeruSettingsToolsShape = {
    runTool: (toolId, input) =>
      Effect.sync(() => {
        ran.push({ toolId, input });
        return { status: "done" };
      }),
    requestCredential: () =>
      Effect.succeed({
        status: "shown" as const,
        cardId: "credential-card",
        note: "End your turn.",
      }),
    postCard: (_context, card) =>
      Effect.sync(() => {
        cards.push(card);
        const cardId = `card-${cards.length}`;
        answers.set(cardId, null);
        return { status: "shown" as const, cardId, replaced: false };
      }),
    readCardAnswer: (_threadId, messageId) => Effect.succeed(answers.get(messageId) ?? null),
    routines: {
      list: () => Effect.succeed([]),
      create: (_threadId, input) => Effect.sync(() => routines.push(input.name)),
      update: () => Effect.void,
      delete: () => Effect.void,
    },
  };
  return { tools, ran, cards, answers, routines };
}

const call = (
  name: string,
  args: Record<string, unknown>,
  capabilities: ReadonlySet<McpInvocationContext.McpCapability> = invocation.capabilities,
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    return yield* server.callTool({ name, arguments: args }).pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        ...invocation,
        capabilities,
      }),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
  });

it.effect("lists every Akeru tool for non-Mastra bots with an object input schema", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const listed = server.tools.filter((entry) => AKERU_MCP_TOOL_NAMES.includes(entry.tool.name));
    expect(listed.map((entry) => entry.tool.name).toSorted()).toEqual(
      [
        ...AKERU_SETTINGS_TOOL_IDS,
        "akeru_request_credential",
        "akeru_send_card",
        "akeru_list_routines",
        "akeru_create_routine",
        "akeru_update_routine",
        "akeru_delete_routines",
      ].toSorted(),
    );
    for (const entry of listed) {
      expect(entry.tool.inputSchema).toMatchObject({ type: "object" });
    }
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("requires the akeru capability", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = fakeTools();
      yield* activateAkeruSettingsTools(fake.tools);
      const denied = yield* call("ManageChat", { action: "pin" }, new Set(["preview"]));
      expect(denied.isError).toBe(true);
      expect(fake.ran).toEqual([]);
      const allowed = yield* call("ManageChat", { action: "pin", threadId: null });
      expect(allowed.isError).toBe(false);
      // Strict providers send null for absent fields; the handler drops them.
      expect(fake.ran).toEqual([{ toolId: "ManageChat", input: { action: "pin" } }]);
    }),
  ).pipe(Effect.provide(TestLayer)),
);

it.effect("asks with a Confirm card before a protected action and runs it once confirmed", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = fakeTools();
      yield* activateAkeruSettingsTools(fake.tools);
      const args = { action: "delete", botId: "bot-2" };

      const first = yield* call("ManageBots", args);
      expect(first.structuredContent).toMatchObject({
        status: "needs-confirmation",
        cardId: "card-1",
      });
      expect(fake.cards[0]).toMatchObject({
        kind: "choice",
        title: "Confirm: delete bot",
        actions: [{ id: "confirm" }, { id: "cancel" }],
      });
      expect(fake.ran).toEqual([]);

      const waiting = yield* call("ManageBots", args);
      expect(waiting.structuredContent).toMatchObject({ status: "awaiting-confirmation" });
      expect(fake.ran).toEqual([]);

      fake.answers.set("card-1", "confirm");
      const confirmed = yield* call("ManageBots", args);
      expect(confirmed.structuredContent).toEqual({ status: "done" });
      expect(fake.ran).toEqual([{ toolId: "ManageBots", input: args }]);

      // The confirmation is spent: the same call asks again.
      const again = yield* call("ManageBots", args);
      expect(again.structuredContent).toMatchObject({
        status: "needs-confirmation",
        cardId: "card-2",
      });
    }),
  ).pipe(Effect.provide(TestLayer)),
);

it.effect("runs reads and reversible changes at once and honors Cancel", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = fakeTools();
      yield* activateAkeruSettingsTools(fake.tools);
      yield* call("ManageBots", { action: "update", name: "Nova" });
      expect(fake.ran).toHaveLength(1);
      expect(fake.cards).toEqual([]);

      const runtime = { action: "update", runtimeMode: "full-access" };
      yield* call("ManageBots", runtime);
      fake.answers.set("card-1", "cancel");
      const cancelled = yield* call("ManageBots", runtime);
      expect(cancelled.structuredContent).toMatchObject({ status: "cancelled" });
      expect(fake.ran).toHaveLength(1);
    }),
  ).pipe(Effect.provide(TestLayer)),
);

it.effect("creates routines only after the person confirms", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = fakeTools();
      yield* activateAkeruSettingsTools(fake.tools);
      const routine = {
        name: "Morning brief",
        instructions: "Summarize my inbox.",
        schedule: { kind: "daily", time: "08:00" },
      };
      yield* call("akeru_create_routine", routine);
      expect(fake.cards[0]?.title).toBe("Create routine “Morning brief”?");
      expect(fake.routines).toEqual([]);
      fake.answers.set("card-1", "confirm");
      yield* call("akeru_create_routine", routine);
      expect(fake.routines).toEqual(["Morning brief"]);
    }),
  ).pipe(Effect.provide(TestLayer)),
);

it.effect("posts cards and credential requests without approval", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = fakeTools();
      yield* activateAkeruSettingsTools(fake.tools);
      const card = yield* call("akeru_send_card", {
        kind: "choice",
        title: "Pick one",
        actions: [{ id: "a", label: "A" }],
      });
      expect(card.isError).toBe(false);
      expect(fake.cards).toEqual([
        { kind: "choice", title: "Pick one", fields: [], actions: [{ id: "a", label: "A" }] },
      ]);
      const credential = yield* call("akeru_send_card", {
        kind: "credential",
        title: "Key",
        actions: [{ id: "save", label: "Save" }],
      });
      expect(credential.isError).toBe(true);
      const request = yield* call("akeru_request_credential", {
        target: "voice",
        provider: "elevenlabs",
      });
      expect(request.structuredContent).toMatchObject({ status: "shown" });
    }),
  ).pipe(Effect.provide(TestLayer)),
);
