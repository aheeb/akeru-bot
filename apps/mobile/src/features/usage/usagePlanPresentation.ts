/**
 * Plan meter wording shared by the iOS and fallback Usage screens.
 *
 * @module features/usage/usagePlanPresentation
 */
import type { UsageProviderPlanLimits } from "@akeru/contracts";

type Translate = (message: string, params?: Readonly<Record<string, string | number>>) => string;

export const PLAN_LABELS: Record<UsageProviderPlanLimits["provider"], string> = {
  "openai-codex": "ChatGPT",
  anthropic: "Claude",
  xai: "Grok",
  "kimi-for-coding": "Kimi For Coding",
  "opencode-go": "OpenCode Go",
};

/** Plan tiers by the words providers use in their plan ids, most specific first. */
const PLAN_TIERS: ReadonlyArray<readonly [string, string]> = [
  ["enterprise", "Enterprise"],
  ["business", "Business"],
  ["team", "Team"],
  ["edu", "Edu"],
  ["pro", "Pro"],
  ["plus", "Plus"],
  // ChatGPT reports Plus as "prolite".
  ["prolite", "Plus"],
  ["go", "Go"],
  ["free", "Free"],
];

const PLAN_ID_PREFIXES = ["self_serve_", "chatgpt_"];

/**
 * A plan as people know it. Display names such as "Free" or "SuperGrok" pass
 * through; raw ids such as "self_serve_business_prolite" become "Business".
 */
export function planName(plan: string): string {
  const trimmed = plan.trim();
  const isId = /[_-]/.test(trimmed) || trimmed === trimmed.toLowerCase();
  if (!isId) return trimmed;
  let id = trimmed.toLowerCase();
  for (const prefix of PLAN_ID_PREFIXES) {
    if (id.startsWith(prefix)) id = id.slice(prefix.length);
  }
  const words = id.split(/[_\-\s]+/).filter(Boolean);
  const tier = PLAN_TIERS.find(([word]) => words.includes(word));
  if (tier) return tier[1];
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export function planTitle(limits: UsageProviderPlanLimits): string {
  const label = PLAN_LABELS[limits.provider];
  return limits.plan === null ? label : `${label} · ${planName(limits.plan)}`;
}

/** Percent of a window still left, clamped to 0–100. */
export function remainingPercent(usedPercent: number): number {
  return Math.min(100, Math.max(0, 100 - usedPercent));
}

export function formatReset(resetsAt: string | null, t: Translate, now = Date.now()): string {
  if (resetsAt === null) return t("Reset time unknown");
  const deltaMs = Date.parse(resetsAt) - now;
  if (Number.isNaN(deltaMs) || deltaMs <= 0) return t("Resets soon");
  const hours = Math.round(deltaMs / (60 * 60 * 1000));
  if (hours < 48) return t("Resets in {hours}h", { hours });
  return t("Resets in {days}d", { days: Math.round(hours / 24) });
}
