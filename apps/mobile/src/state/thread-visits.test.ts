import { AtomRegistry } from "effect/unstable/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  createThreadVisits,
  threadVisitReference,
  type ThreadVisitsStorage,
} from "./thread-visits";

function memoryStorage(initial: {
  readonly baselineAt: string | null;
  readonly visits: ReadonlyArray<readonly [string, string]>;
}) {
  const writes: Array<readonly [string, string]> = [];
  let release: () => void = () => {};
  const loaded = new Promise<void>((resolve) => {
    release = resolve;
  });
  const storage: ThreadVisitsStorage = {
    load: async () => {
      await loaded;
      return initial;
    },
    saveVisit: async (key, visitedAt) => {
      writes.push([key, visitedAt]);
    },
    saveBaseline: async (baselineAt) => {
      writes.push(["baseline", baselineAt]);
    },
  };
  return { storage, writes, release };
}

function harness(initial: Parameters<typeof memoryStorage>[0]) {
  const memory = memoryStorage(initial);
  const registry = AtomRegistry.make();
  const errors: string[] = [];
  const visits = createThreadVisits({
    registry,
    storage: memory.storage,
    now: () => new Date("2026-10-16T12:00:00.000Z"),
    onError: (operation) => errors.push(operation),
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { ...memory, registry, visits, errors, flush };
}

describe("thread visits", () => {
  it("reads nothing as unread until storage loads", async () => {
    const test = harness({ baselineAt: "2026-10-01T00:00:00.000Z", visits: [["env:a", "x"]] });
    const hydrated = test.visits.hydrate();
    expect(test.registry.get(test.visits.referenceAtom("env:a"))).toBeNull();
    test.release();
    await hydrated;
    expect(test.registry.get(test.visits.referenceAtom("env:a"))).toBe("x");
    expect(test.registry.get(test.visits.referenceAtom("env:b"))).toBe("2026-10-01T00:00:00.000Z");
  });

  it("records the first-run baseline once", async () => {
    const test = harness({ baselineAt: null, visits: [] });
    test.release();
    await test.visits.hydrate();
    await test.flush();
    expect(test.writes).toEqual([["baseline", "2026-10-16T12:00:00.000Z"]]);
    expect(threadVisitReference(test.registry.get(test.visits.stateAtom), "env:new")).toBe(
      "2026-10-16T12:00:00.000Z",
    );
  });

  it("writes one row per visit and only moves visits forward", async () => {
    const test = harness({ baselineAt: "2026-10-01T00:00:00.000Z", visits: [] });
    test.release();
    await test.visits.hydrate();
    expect(test.visits.markVisited("env:a", "2026-10-16T10:00:00.000Z")).toBe(true);
    expect(test.visits.markVisited("env:a", "2026-10-16T09:00:00.000Z")).toBe(false);
    test.visits.markUnread("env:a", "2026-10-16T08:59:59.999Z");
    await test.flush();
    expect(test.writes).toEqual([
      ["env:a", "2026-10-16T10:00:00.000Z"],
      ["env:a", "2026-10-16T08:59:59.999Z"],
    ]);
    expect(test.visits.visitAt("env:a")).toBe("2026-10-16T08:59:59.999Z");
  });

  it("keeps visits recorded while storage was still loading", async () => {
    const test = harness({
      baselineAt: "2026-10-01T00:00:00.000Z",
      visits: [
        ["env:a", "2026-10-15T00:00:00.000Z"],
        ["env:b", "2026-10-15T00:00:00.000Z"],
      ],
    });
    const hydrated = test.visits.hydrate();
    test.visits.markVisited("env:a", "2026-10-16T11:00:00.000Z");
    test.release();
    await hydrated;
    expect(test.visits.visitAt("env:a")).toBe("2026-10-16T11:00:00.000Z");
    expect(test.visits.visitAt("env:b")).toBe("2026-10-15T00:00:00.000Z");
  });

  it("keeps working for the session when storage cannot load", async () => {
    const registry = AtomRegistry.make();
    const errors: string[] = [];
    const visits = createThreadVisits({
      registry,
      storage: {
        load: () => Promise.reject(new Error("no database")),
        saveVisit: () => Promise.reject(new Error("no database")),
        saveBaseline: () => Promise.reject(new Error("no database")),
      },
      now: () => new Date("2026-10-16T12:00:00.000Z"),
      onError: (operation) => errors.push(operation),
    });
    await visits.hydrate();
    visits.markVisited("env:a", "2026-10-16T12:30:00.000Z");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(registry.get(visits.referenceAtom("env:a"))).toBe("2026-10-16T12:30:00.000Z");
    expect(registry.get(visits.referenceAtom("env:b"))).toBe("2026-10-16T12:00:00.000Z");
    expect(errors).toEqual(["load", "save"]);
  });
});
