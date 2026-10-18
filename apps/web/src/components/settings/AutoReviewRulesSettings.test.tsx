import type { ApprovalRule } from "@akeru/contracts";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { visitElements } from "../../test/reactElementTree";
import { reactHookHarness as hooks } from "../../test/reactHookHarness";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useCallback: reactHookHarness.useCallback,
    useMemo: reactHookHarness.useMemo,
    useRef: reactHookHarness.useRef,
    useState: reactHookHarness.useState,
  };
});

vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});

vi.mock("../../i18n", async () => {
  const { createTranslator } = await import("@akeru/client-runtime/i18n");
  const translator = createTranslator("en");
  return { useI18n: () => ({ ...translator, t: translator.translate }) };
});

const settings = vi.hoisted(() => ({
  rules: [] as ReadonlyArray<ApprovalRule>,
  update: (() => Promise.resolve(true)) as (patch: unknown) => Promise<boolean>,
}));

vi.mock("../../hooks/useSettings", () => ({
  usePrimarySettings: () => ({ approvalRules: settings.rules }),
  useUpdatePrimarySettings: () => settings.update,
}));

import { AutoReviewRulesSection } from "./AutoReviewRulesSettings";

function render() {
  hooks.beginRender();
  return AutoReviewRulesSection() as ReactElement<Record<string, unknown>>;
}

function call(handler: unknown, ...args: ReadonlyArray<unknown>) {
  if (typeof handler !== "function") throw new Error("Expected an event handler.");
  handler(...args);
}

function findRule(tree: ReactElement<Record<string, unknown>>, action: string) {
  const row = visitElements(
    tree,
    ({ props }) => (props.rule as ApprovalRule | undefined)?.action === action,
  );
  if (!row) throw new Error(`Expected a rule row for ${action}.`);
  return row;
}

describe("AutoReviewRulesSection", () => {
  beforeEach(() => {
    hooks.reset();
    settings.rules = [];
    settings.update = vi.fn(() => Promise.resolve(true));
  });

  it("adds a rule at the action's current behavior", () => {
    const tree = render();
    const add = visitElements(tree, ({ props }) => props.onClick !== undefined);
    call(add?.props.onClick);
    expect(settings.update).toHaveBeenCalledWith({
      approvalRules: [{ action: "send", decision: "ask" }],
    });
  });

  it("changes and removes a rule, offering only unused actions", async () => {
    settings.rules = [
      { action: "send", decision: "ask" },
      { action: "delete", decision: "allow" },
    ];
    const tree = render();
    const send = findRule(tree, "send");
    expect(send.props.availableActions).not.toContain("delete");
    call(send.props.onChange, { action: "send", decision: "allow" });
    expect(settings.update).toHaveBeenLastCalledWith({
      approvalRules: [
        { action: "send", decision: "allow" },
        { action: "delete", decision: "allow" },
      ],
    });
    // The removal builds on the change before it, even before the server reports back.
    call(findRule(tree, "delete").props.onRemove);
    await vi.waitFor(() =>
      expect(settings.update).toHaveBeenLastCalledWith({
        approvalRules: [{ action: "send", decision: "allow" }],
      }),
    );
  });

  it("shows edits at once and saves them in order", async () => {
    settings.rules = [{ action: "send", decision: "ask" }];
    const resolvers: Array<(saved: boolean) => void> = [];
    settings.update = vi.fn(() => new Promise<boolean>((resolve) => resolvers.push(resolve)));
    call(findRule(render(), "send").props.onChange, { action: "send", decision: "allow" });
    const edited = render();
    expect(findRule(edited, "send").props.rule).toEqual({ action: "send", decision: "allow" });
    call(findRule(edited, "send").props.onRemove);
    expect(visitElements(render(), ({ props }) => props.rule !== undefined)).toBeNull();

    // The second save waits for the first.
    await Promise.resolve();
    expect(settings.update).toHaveBeenCalledTimes(1);
    resolvers[0]!(true);
    await vi.waitFor(() => expect(settings.update).toHaveBeenCalledTimes(2));
    expect(settings.update).toHaveBeenLastCalledWith({ approvalRules: [] });
  });

  it("drops the draft when a save fails, showing what the server kept", async () => {
    settings.rules = [{ action: "send", decision: "ask" }];
    let resolve: (saved: boolean) => void = () => undefined;
    settings.update = vi.fn(() => new Promise<boolean>((done) => (resolve = done)));
    call(findRule(render(), "send").props.onChange, { action: "send", decision: "allow" });
    expect(findRule(render(), "send").props.rule).toEqual({ action: "send", decision: "allow" });
    expect(settings.update).toHaveBeenCalledTimes(1);
    resolve(false);
    await vi.waitFor(() =>
      expect(findRule(render(), "send").props.rule).toEqual({ action: "send", decision: "ask" }),
    );
  });
});
