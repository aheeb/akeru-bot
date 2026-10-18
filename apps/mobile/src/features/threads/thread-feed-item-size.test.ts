import { describe, expect, it } from "vite-plus/test";

import type { ThreadFeedActivity, ThreadFeedEntry } from "../../lib/threadActivity";
import {
  collapsedWorkLogHeight,
  deriveThreadFeedRowSizing,
  resolveThreadFeedFixedItemSize,
  WORK_GROUP_TOGGLE_HEIGHT,
} from "./thread-feed-item-size";

function activity(id: string, overrides: Partial<ThreadFeedActivity> = {}): ThreadFeedActivity {
  return {
    id,
    createdAt: "2026-10-17T10:00:00.000Z",
    turnId: null,
    summary: "Ran command",
    detail: null,
    canExpand: true,
    getFullDetail: () => null,
    getCopyText: () => "",
    icon: "command",
    toolLike: true,
    status: "success",
    ...overrides,
  };
}

const activityGroup = (activities: ReadonlyArray<ThreadFeedActivity>): ThreadFeedEntry => ({
  type: "activity-group",
  id: "group",
  createdAt: "2026-10-17T10:00:00.000Z",
  turnId: null,
  activities,
});

const defaultSizing = deriveThreadFeedRowSizing({ baseFontSize: 16, fontScale: 1 });

describe("resolveThreadFeedFixedItemSize", () => {
  it("keeps timeline chrome on the premeasured path", () => {
    expect(
      resolveThreadFeedFixedItemSize(
        {
          type: "work-toggle",
          id: "work-toggle:group",
          createdAt: "2026-10-17T10:00:00.000Z",
          turnId: null,
          groupId: "group",
          hiddenCount: 2,
          expanded: false,
          onlyToolActivities: true,
        },
        defaultSizing,
        {},
      ),
    ).toBe(WORK_GROUP_TOGGLE_HEIGHT);
    expect(
      resolveThreadFeedFixedItemSize(
        { type: "working", id: "working-indicator-row", createdAt: "2026-10-17T10:00:00.000Z" },
        defaultSizing,
        {},
      ),
    ).toBe(41);
  });

  it("predicts collapsed work logs and measures expanded ones", () => {
    const rows = [activity("a"), activity("b")];
    expect(resolveThreadFeedFixedItemSize(activityGroup(rows), defaultSizing, {})).toBe(
      collapsedWorkLogHeight(rows, 16),
    );
    expect(
      resolveThreadFeedFixedItemSize(activityGroup(rows), defaultSizing, { b: true }),
    ).toBeUndefined();
  });

  it("leaves every row to native measurement under accessibility text scaling", () => {
    const scaled = deriveThreadFeedRowSizing({ baseFontSize: 16, fontScale: 1.235 });
    expect(scaled.fixedSizesAllowed).toBe(false);
    expect(scaled.textSizeKey).not.toBe(defaultSizing.textSizeKey);
    expect(
      resolveThreadFeedFixedItemSize(activityGroup([activity("a")]), scaled, {}),
    ).toBeUndefined();
  });
});

describe("collapsedWorkLogHeight", () => {
  it("adds the work log label only when a row is not a tool call", () => {
    const toolRows = [activity("a"), activity("b")];
    expect(collapsedWorkLogHeight(toolRows, 16)).toBe(4 + 2 * 32 + 1);
    expect(collapsedWorkLogHeight([...toolRows, activity("c", { toolLike: false })], 16)).toBe(
      4 + 16 + 2 + 3 * 32 + 2,
    );
  });

  it("drops neutral tool rows the log does not show", () => {
    expect(collapsedWorkLogHeight([activity("a", { status: "neutral" })], 16)).toBe(0);
  });
});
