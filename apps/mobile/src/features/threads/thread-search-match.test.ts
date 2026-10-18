import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../components/AppText", () => ({ AppText: "Text" }));
vi.mock("../../lib/i18n", () => ({ useMobileI18n: () => ({ t: (key: string) => key }) }));

import { plainSnippet } from "./thread-search-match";

describe("plainSnippet", () => {
  it("drops markdown so a search snippet reads as plain text", () => {
    expect(plainSnippet("**The Last Light on Garrow Point** Elias")).toBe(
      "The Last Light on Garrow Point Elias",
    );
    expect(plainSnippet("See [the docs](https://x.dev) and `code`")).toBe("See the docs and code");
    expect(plainSnippet("## Plan\n- *quick* note")).toBe("Plan - quick note");
  });
});
