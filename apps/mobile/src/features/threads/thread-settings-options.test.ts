import type { ProviderOptionDescriptor } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { RUNTIME_MODE_CHOICES, selectableChoices } from "./thread-settings-options";

const effortDescriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
  id: "effort",
  label: "Reasoning",
  type: "select",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
    { id: "ultrathink", label: "Ultrathink" },
    { id: "ultracode", label: "Ultracode" },
  ],
  currentValue: "high",
  promptInjectedValues: ["ultrathink"],
};

describe("selectableChoices", () => {
  it("hides prompt-injected and workflow-trigger choices, keeping declared order", () => {
    expect(selectableChoices(effortDescriptor).map((choice) => choice.id)).toEqual([
      "low",
      "medium",
      "high",
    ]);
  });
});

describe("RUNTIME_MODE_CHOICES", () => {
  it("offers every runtime mode once, from most careful to least", () => {
    expect(RUNTIME_MODE_CHOICES.map((choice) => [choice.mode, choice.label])).toEqual([
      ["approval-required", "Ask me first"],
      ["auto-accept-edits", "Allow file edits"],
      ["auto", "Ask for risky actions"],
      ["full-access", "Do it without asking"],
    ]);
  });
});
