import { describe, expect, it } from "vite-plus/test";

import { messagePreviewLine } from "./messagePreview.ts";

describe("messagePreviewLine", () => {
  it("flattens markdown into one plain line", () => {
    expect(
      messagePreviewLine(
        "## Friday\n\n- **Schedule:** none\n- See [the doc](https://x.y)\n\n```ts\nconst a = 1;\n```\nDone _now_.",
      ),
    ).toBe("Friday Schedule: none See the doc Done now.");
  });

  it("drops an unfinished code fence", () => {
    expect(messagePreviewLine("Here is the fix:\n```diff\n- a\n+ b")).toBe("Here is the fix:");
  });
});
