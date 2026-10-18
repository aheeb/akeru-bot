import type { Routine } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deletedRoutineReceiptSources, shellSnapshotRoutines } from "./routineReceiptSources.ts";

describe("deleted routine receipt sources", () => {
  it("retains only the chat label of a deleted routine", () => {
    const active = {
      id: "active",
      targetThreadId: "thread-1",
      job: "Active task",
      createdAt: "2026-09-29T00:00:00.000Z",
      deletedAt: null,
      procedure: "Private active instructions",
    } as Routine;
    const deleted = {
      ...active,
      id: "deleted",
      job: "Daily digest",
      deletedAt: "2026-09-29T01:00:00.000Z",
      procedure: "Private deleted instructions",
    } as Routine;

    expect(deletedRoutineReceiptSources([active, deleted])).toEqual([
      {
        id: deleted.id,
        targetThreadId: deleted.targetThreadId,
        job: deleted.job,
        createdAt: deleted.createdAt,
      },
    ]);
  });

  it("never keeps receipts for deleted follow-ups or check-ins", () => {
    const followUp = {
      id: "follow-up",
      origin: "bot",
      targetThreadId: "thread-1",
      job: "Check CI",
      createdAt: "2026-09-29T00:00:00.000Z",
      deletedAt: "2026-09-29T01:00:00.000Z",
    } as Routine;
    expect(deletedRoutineReceiptSources([followUp])).toEqual([]);
  });
});

describe("shell snapshot routines", () => {
  const NOW = Date.parse("2026-10-16T00:00:00.000Z");
  const base = {
    targetThreadId: "thread-1",
    job: "Job",
    createdAt: "2026-09-01T00:00:00.000Z",
    deletedAt: null,
  };
  it("keeps live user routines and pending or recent follow-ups only", () => {
    const routines = [
      { ...base, id: "user", lifecycle: "completed", updatedAt: "2026-01-01T00:00:00.000Z" },
      {
        ...base,
        id: "pending",
        origin: "bot",
        lifecycle: "enabled",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        ...base,
        id: "recent",
        origin: "bot",
        lifecycle: "completed",
        updatedAt: "2026-10-12T00:00:00.000Z",
      },
      {
        ...base,
        id: "old",
        origin: "bot",
        lifecycle: "completed",
        updatedAt: "2026-10-01T00:00:00.000Z",
      },
      {
        ...base,
        id: "deleted",
        origin: "bot",
        lifecycle: "deleted",
        updatedAt: "2026-10-15T00:00:00.000Z",
        deletedAt: "2026-10-15T00:00:00.000Z",
      },
    ] as unknown as Routine[];
    expect(shellSnapshotRoutines(routines, NOW).map((routine) => routine.id)).toEqual([
      "user",
      "pending",
      "recent",
    ]);
  });
});
