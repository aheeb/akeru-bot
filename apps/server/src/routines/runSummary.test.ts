import { MessageId, type OrchestrationMessage } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { routineRunReplySummary } from "./runSummary.ts";

const message = (
  id: string,
  text: string,
  createdAt: string,
  extra: Partial<OrchestrationMessage> = {},
): OrchestrationMessage => ({
  id: MessageId.make(id),
  role: "assistant",
  text,
  turnId: null,
  streaming: false,
  createdAt,
  updatedAt: createdAt,
  ...extra,
});

describe("routineRunReplySummary", () => {
  it("summarizes the last reply since the run started as one plain line", () => {
    expect(
      routineRunReplySummary(
        [
          message("old", "Earlier answer", "2026-10-16T08:00:00.000Z"),
          message(
            "reply",
            "## Friday, October 16\n\n- **Schedule:** nothing booked\n- See [the doc](https://example.com)",
            "2026-10-16T08:30:05.000Z",
          ),
        ],
        "2026-10-16T08:30:00.000Z",
      ),
    ).toBe("Friday, October 16 Schedule: nothing booked See the doc");
  });

  it("names the card a run left behind", () => {
    expect(
      routineRunReplySummary(
        [
          message("card", "**New Email**", "2026-10-16T08:30:05.000Z", {
            card: {
              kind: "email",
              title: "New Email",
              fields: [],
              actions: [{ id: "send", label: "Send email" }],
            },
          }),
        ],
        "2026-10-16T08:30:00.000Z",
      ),
    ).toBe("“New Email”");
  });

  it("cuts long replies and ignores runs that said nothing new", () => {
    const summary = routineRunReplySummary(
      [message("reply", "word ".repeat(80), "2026-10-16T08:30:05.000Z")],
      "2026-10-16T08:30:00.000Z",
    );
    expect(summary?.length).toBe(160);
    expect(summary?.endsWith("…")).toBe(true);
    expect(
      routineRunReplySummary(
        [message("old", "Earlier answer", "2026-10-16T08:00:00.000Z")],
        "2026-10-16T08:30:00.000Z",
      ),
    ).toBeNull();
  });
});
