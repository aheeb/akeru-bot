import { describe, expect, it } from "vite-plus/test";

import {
  COMPUTER_TYPE_LIMIT,
  computerKeyPressAction,
  computerNamedKeyAction,
  computerTextChangeActions,
} from "./computerKeyboard";

const backspace = { _tag: "key", key: "BackSpace" } as const;

describe("computerNamedKeyAction", () => {
  it("uses the key names web sends", () => {
    expect(computerNamedKeyAction("Enter")).toEqual({ _tag: "key", key: "Return" });
    expect(computerNamedKeyAction("Backspace")).toEqual(backspace);
    expect(computerNamedKeyAction("Tab")).toEqual({ _tag: "key", key: "Tab" });
    expect(computerNamedKeyAction("Escape")).toEqual({ _tag: "key", key: "Escape" });
  });
});

describe("computerTextChangeActions", () => {
  it("types appended text", () => {
    expect(computerTextChangeActions("", "a")).toEqual([{ _tag: "type", text: "a" }]);
    expect(computerTextChangeActions("pass", "passw0rd")).toEqual([{ _tag: "type", text: "w0rd" }]);
  });

  it("presses BackSpace for removed text", () => {
    expect(computerTextChangeActions("abc", "ab")).toEqual([backspace]);
    expect(computerTextChangeActions("abc", "")).toEqual([backspace, backspace, backspace]);
  });

  it("replaces a changed ending, as autocorrect and input methods do", () => {
    expect(computerTextChangeActions("teh", "the")).toEqual([
      backspace,
      backspace,
      { _tag: "type", text: "he" },
    ]);
    expect(computerTextChangeActions("ni", "你")).toEqual([
      backspace,
      backspace,
      { _tag: "type", text: "你" },
    ]);
  });

  it("counts an emoji as one character", () => {
    expect(computerTextChangeActions("ok👍", "ok")).toEqual([backspace]);
    expect(computerTextChangeActions("ok👍", "ok👎")).toEqual([
      backspace,
      { _tag: "type", text: "👎" },
    ]);
  });

  it("does nothing when the text did not change", () => {
    expect(computerTextChangeActions("same", "same")).toEqual([]);
  });

  it("splits a long paste into chunks the contract accepts", () => {
    const actions = computerTextChangeActions("", "x".repeat(COMPUTER_TYPE_LIMIT + 10));
    expect(actions.map((action) => (action._tag === "type" ? action.text.length : 0))).toEqual([
      COMPUTER_TYPE_LIMIT,
      10,
    ]);
  });
});

describe("computerKeyPressAction", () => {
  it("sends BackSpace only when nothing is buffered", () => {
    expect(computerKeyPressAction("Backspace", "")).toEqual(backspace);
    // With text buffered, the text change that follows carries the deletion.
    expect(computerKeyPressAction("Backspace", "a")).toBeNull();
    expect(computerKeyPressAction("a", "")).toBeNull();
  });
});
