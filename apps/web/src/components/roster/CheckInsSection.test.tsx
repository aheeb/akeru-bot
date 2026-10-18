import type { BotCheckInsView } from "@akeru/client-runtime/routines";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { CheckInsSection } from "./CheckInsSection";
import { RoutinePanel } from "./RoutinePanel";

const view: BotCheckInsView = {
  kind: "ready",
  level: "on",
  nextCheckInAt: "2026-10-16T13:00:00.000Z",
  followUps: [
    {
      id: "follow-up-1",
      title: "Check the release build",
      note: "CI was still running at 10:00",
      dueAt: "2026-10-16T12:00:00.000Z",
      threadId: "thread-1",
      chatTitle: "Release work",
    },
  ],
  recent: [
    {
      id: "run-1",
      kind: "check-in",
      title: "Check-in",
      outcome: "quiet",
      summary: "Nothing new in the inbox",
      at: "2026-10-16T09:00:00.000Z",
      threadId: "thread-1",
      messageId: null,
    },
  ],
};

describe("CheckInsSection", () => {
  it("lists follow-ups with a way to cancel each, the next check-in, and recent runs", () => {
    const markup = renderToStaticMarkup(
      <CheckInsSection view={view} onCancelFollowUp={() => undefined} />,
    );
    expect(markup).toContain("Check-ins");
    expect(markup).toContain("Next check-in");
    expect(markup).toContain("Check the release build");
    expect(markup).toContain("Release work");
    expect(markup).toContain("Cancel follow-up “Check the release build”");
    // Recent runs stay collapsed behind their count until asked for.
    expect(markup).toContain("1 recent run");
    expect(markup).not.toContain("Nothing new in the inbox");
  });

  it("says what the level means when no check-in is scheduled", () => {
    const markup = renderToStaticMarkup(
      <CheckInsSection
        view={{ ...view, level: "light", nextCheckInAt: null, followUps: [], recent: [] }}
      />,
    );
    expect(markup).toContain("Follows up when it said it would. Never starts on its own.");
    expect(markup).toContain("No follow-ups scheduled.");
  });

  it("renders nothing until the bot's check-ins load", () => {
    expect(renderToStaticMarkup(<CheckInsSection view={{ kind: "loading" }} />)).toBe("");
  });

  it("sits above the routines in the routine panel", () => {
    const markup = renderToStaticMarkup(
      <RoutinePanel botName="Rivet" status="ready" routines={[]} checkIns={{ view }} />,
    );
    expect(markup.indexOf("Check-ins")).toBeGreaterThanOrEqual(0);
    expect(markup.indexOf("Check-ins")).toBeLessThan(markup.indexOf("Routines"));
  });
});
