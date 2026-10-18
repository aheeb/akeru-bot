import { scaledTypographyLineHeight } from "../../lib/appearancePreferences";
import type { ThreadFeedActivity, ThreadFeedEntry } from "../../lib/threadActivity";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";

// Pre-measurement heights for the feed's getFixedItemSize, mirroring the
// classNames in renderFeedEntry and thread-work-log.tsx; keep them in sync. A
// fixed size makes LegendList skip native measurement for that row entirely,
// so only chrome whose height is known exactly qualifies. Content-driven rows
// (messages, cards, expanded work rows) stay measured.
const TURN_FOLD_HEIGHT = 56; // min-h-11 (44) + mb-3 (12)
// The working row has no min-height clamp; its height follows the scaled
// text-xs line height.
const WORKING_ROW_VERTICAL_EXTRAS = 24; // py-1 (8) + mb-4 (16)
const WORK_ROW_HEIGHT = 32; // min-h-8
const WORK_ROW_GAP = 1; // gap-px
const WORK_LOG_HEADER_PADDING = 2; // pb-0.5 under the "work log" label
const WORK_LOG_BOTTOM_MARGIN = 4; // mb-1

export const WORK_GROUP_TOGGLE_HEIGHT = 36; // min-h-8 (32) + mb-1 (4)

/** Tool-like activities with a neutral status carry no signal worth a row. */
export function visibleWorkLogActivities(
  activities: ReadonlyArray<ThreadFeedActivity>,
): ReadonlyArray<ThreadFeedActivity> {
  return activities.filter((activity) => !(activity.toolLike && activity.status === "neutral"));
}

/**
 * Collapsed work-log rows are single-line inside a min-height that stays
 * taller than the text at every supported base font size, so their height is
 * deterministic. The "work log" label has no such clamp and follows the scaled
 * text-2xs line height.
 */
export function collapsedWorkLogHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  baseFontSize: number,
): number {
  const rows = visibleWorkLogActivities(activities);
  if (rows.length === 0) {
    return 0;
  }
  const onlyToolRows = rows.every((row) => row.toolLike);
  const headerHeight =
    scaledTypographyLineHeight(MOBILE_TYPOGRAPHY.caption, baseFontSize) + WORK_LOG_HEADER_PADDING;
  return (
    WORK_LOG_BOTTOM_MARGIN +
    (onlyToolRows ? 0 : headerHeight) +
    rows.length * WORK_ROW_HEIGHT +
    (rows.length - 1) * WORK_ROW_GAP
  );
}

export interface ThreadFeedRowSizing {
  /** Changes whenever any predicted row height can change; the feed drops cached sizes on change. */
  readonly textSizeKey: string;
  readonly baseFontSize: number;
  /**
   * Accessibility text sizes scale native text past the authored line heights
   * these predictions assume, so rows are measured instead of promised a size.
   */
  readonly fixedSizesAllowed: boolean;
}

export function deriveThreadFeedRowSizing(input: {
  readonly baseFontSize: number;
  readonly fontScale: number;
}): ThreadFeedRowSizing {
  return {
    textSizeKey: `${input.baseFontSize}:${input.fontScale}`,
    baseFontSize: input.baseFontSize,
    fixedSizesAllowed: Math.abs(input.fontScale - 1) < 0.001,
  };
}

/**
 * The exact height of a feed row that can be known before it renders, or
 * undefined to let LegendList measure it. Without this every row above the
 * viewport is assumed to be estimatedItemSize tall, and scrolling up through
 * unmeasured chrome corrects each row as it mounts.
 */
export function resolveThreadFeedFixedItemSize(
  entry: ThreadFeedEntry,
  sizing: ThreadFeedRowSizing,
  expandedWorkRows: Readonly<Record<string, boolean>>,
): number | undefined {
  if (!sizing.fixedSizesAllowed) {
    return undefined;
  }
  switch (entry.type) {
    case "turn-fold":
      return TURN_FOLD_HEIGHT;
    case "work-toggle":
      return WORK_GROUP_TOGGLE_HEIGHT;
    case "working":
      return (
        WORKING_ROW_VERTICAL_EXTRAS +
        scaledTypographyLineHeight(MOBILE_TYPOGRAPHY.label, sizing.baseFontSize)
      );
    case "activity-group":
      // Expanded rows append a variable detail block.
      return entry.activities.some((activity) => expandedWorkRows[activity.id])
        ? undefined
        : collapsedWorkLogHeight(entry.activities, sizing.baseFontSize);
    case "message":
    case "delegation":
    case "receipt":
      return undefined;
  }
}
