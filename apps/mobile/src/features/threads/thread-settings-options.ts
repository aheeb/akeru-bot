import type { ProviderOptionDescriptor, RuntimeMode } from "@akeru/contracts";

/**
 * Desktop-oriented effort keywords that don't belong in the phone picker.
 * Prompt-injected values (ultrathink and friends) are filtered from the
 * descriptor metadata; ultracode is a real option but a workflow trigger, not
 * a reasoning level. A value set elsewhere still displays, it just isn't
 * offered.
 */
const HIDDEN_EFFORT_OPTION_IDS: ReadonlySet<string> = new Set(["ultracode"]);

/**
 * How much a bot may do before asking, in plain words. Labels and descriptions
 * are English catalog keys; render them through `t()`.
 */
export const RUNTIME_MODE_CHOICES: ReadonlyArray<{
  readonly mode: RuntimeMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "approval-required",
    label: "Ask me first",
    description: "Asks before it changes anything on your computer.",
  },
  {
    mode: "auto-accept-edits",
    label: "Allow file edits",
    description: "Changes files without asking. Asks before anything else.",
  },
  {
    mode: "auto",
    label: "Ask for risky actions",
    description: "Does safe things on its own and asks before risky ones.",
  },
  {
    mode: "full-access",
    label: "Do it without asking",
    description: "Does everything on your computer without asking.",
  },
];

export function selectableChoices(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
) {
  const injected = new Set(descriptor.promptInjectedValues ?? []);
  return descriptor.options.filter(
    (option) => !injected.has(option.id) && !HIDDEN_EFFORT_OPTION_IDS.has(option.id),
  );
}
