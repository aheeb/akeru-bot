import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import {
  BotId,
  EnvironmentId,
  type OrchestrationBot,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildFavoriteBotHeroes,
  favoriteBotKey,
  favoriteHeroThreadKeys,
  withFavoriteBot,
} from "./favorite-bots";

const ENV = EnvironmentId.make("environment-local");
const OTHER_ENV = EnvironmentId.make("environment-remote");
const ADA = BotId.make("bot-ada");
const BEA = BotId.make("bot-bea");
const CY = BotId.make("bot-cy");

function makeBot(id: BotId, name: string, extra: Partial<OrchestrationBot> = {}): OrchestrationBot {
  return {
    id,
    name,
    title: "Assistant",
    label: null,
    description: null,
    disabledMcpServerIds: [],
    avatar: { kind: "blob", shape: "circle", color: "#ff8800" },
    engine: null,
    sandbox: null,
    runtimeMode: "full-access",
    usageCap: null,
    imageProvider: null,
    voiceEnabled: false,
    channelBindings: [],
    groupId: null,
    archivedAt: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...extra,
  };
}

function makeThread(
  id: string,
  updatedAt: string,
  extra: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId: ProjectId.make("project-1"),
    title: id,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    latestTurn: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    session: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...extra,
  };
}

describe("withFavoriteBot", () => {
  it("adds at the end and removes in place, so the hero order is the order added", () => {
    const added = withFavoriteBot(["a", "b"], "c", true);
    expect(added).toEqual(["a", "b", "c"]);
    expect(withFavoriteBot(added, "b", false)).toEqual(["a", "c"]);
  });

  it("keeps the list unchanged when the state already matches", () => {
    const keys = ["a", "b"];
    expect(withFavoriteBot(keys, "a", true)).toBe(keys);
    expect(withFavoriteBot(keys, "z", false)).toEqual(keys);
  });
});

describe("buildFavoriteBotHeroes", () => {
  const environments = [
    { environmentId: ENV, bots: [makeBot(ADA, "Ada"), makeBot(BEA, "Bea")] },
    {
      environmentId: OTHER_ENV,
      bots: [makeBot(CY, "Cy"), makeBot(ADA, "Remote Ada", { archivedAt: "2026-06-02T00:00:00Z" })],
    },
  ];

  it("returns favorites in favorite order with each bot's latest chat", () => {
    const threads = [
      makeThread("ada-old", "2026-06-02T00:00:00.000Z", { botId: ADA }),
      makeThread("ada-new", "2026-06-03T00:00:00.000Z", { botId: ADA }),
    ];
    const heroes = buildFavoriteBotHeroes({
      favoriteKeys: [favoriteBotKey(OTHER_ENV, CY), favoriteBotKey(ENV, ADA)],
      environments,
      threads,
      environmentId: null,
    });
    expect(heroes.map((hero) => [hero.bot.name, hero.chat?.id ?? null])).toEqual([
      ["Cy", null],
      ["Ada", "ada-new"],
    ]);
  });

  it("drops archived bots, unknown keys, duplicates, and other environments when filtered", () => {
    const favoriteKeys = [
      favoriteBotKey(ENV, BEA),
      favoriteBotKey(ENV, BEA),
      favoriteBotKey(OTHER_ENV, ADA),
      favoriteBotKey(ENV, "bot-gone"),
      favoriteBotKey(OTHER_ENV, CY),
    ];
    expect(
      buildFavoriteBotHeroes({ favoriteKeys, environments, threads: [], environmentId: null }).map(
        (hero) => hero.bot.name,
      ),
    ).toEqual(["Bea", "Cy"]);
    expect(
      buildFavoriteBotHeroes({ favoriteKeys, environments, threads: [], environmentId: ENV }).map(
        (hero) => hero.bot.name,
      ),
    ).toEqual(["Bea"]);
  });
});

describe("favoriteHeroThreadKeys", () => {
  it("collects only the chats the heroes open", () => {
    const threads = [
      makeThread("ada-old", "2026-06-02T00:00:00.000Z", { botId: ADA }),
      makeThread("ada-new", "2026-06-03T00:00:00.000Z", { botId: ADA }),
    ];
    const heroes = buildFavoriteBotHeroes({
      favoriteKeys: [favoriteBotKey(ENV, ADA), favoriteBotKey(ENV, BEA)],
      environments: [{ environmentId: ENV, bots: [makeBot(ADA, "Ada"), makeBot(BEA, "Bea")] }],
      threads,
      environmentId: null,
    });
    expect([...favoriteHeroThreadKeys(heroes)]).toEqual([`${ENV}:ada-new`]);
  });
});
