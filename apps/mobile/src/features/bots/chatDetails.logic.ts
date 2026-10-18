/**
 * Pure rules behind the iPhone bot and group details sheets: what a profile
 * save sends, and whether tapping a bot in a group's member list adds it,
 * removes it, or is refused by the server's group invariants.
 *
 * @module features/bots/chatDetails.logic
 */
import {
  isGroupBotMember,
  type BotAvatar,
  type BotId,
  type OrchestrationBot,
  type OrchestrationGroup,
} from "@akeru/contracts";

import { groupChatBots } from "../threads/threadIdentity";

/** The editable profile fields as typed. `avatar` stays null until the user picks one. */
export interface BotProfileDraft {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly avatar: BotAvatar | null;
}

/** The `bot.update` fields a profile save changes. Empty when nothing changed. */
export interface BotProfilePatch {
  name?: string;
  label?: string | null;
  description?: string | null;
  avatar?: BotAvatar;
}

type BotProfile = Pick<OrchestrationBot, "name" | "label" | "description" | "avatar">;

export function botProfileDraft(bot: BotProfile): BotProfileDraft {
  return {
    name: bot.name,
    label: bot.label ?? "",
    description: bot.description ?? "",
    avatar: null,
  };
}

function sameAvatar(left: BotAvatar, right: BotAvatar): boolean {
  if (left.kind === "blob" && right.kind === "blob") {
    return left.shape === right.shape && left.color.toLowerCase() === right.color.toLowerCase();
  }
  if (left.kind === "dither" && right.kind === "dither") return left.seed === right.seed;
  if (left.kind === "image" && right.kind === "image") {
    return left.assetPath === right.assetPath && left.dithered === right.dithered;
  }
  return false;
}

/**
 * Fields that differ from the saved bot, trimmed the way the server stores
 * them: a blank label or description clears it. Web's profile editor applies
 * the same rule.
 */
export function botProfilePatch(bot: BotProfile, draft: BotProfileDraft): BotProfilePatch {
  const patch: BotProfilePatch = {};
  const name = draft.name.trim();
  if (name.length > 0 && name !== bot.name) patch.name = name;
  const label = draft.label.trim() || null;
  if (label !== (bot.label ?? null)) patch.label = label;
  const description = draft.description.trim() || null;
  if (description !== (bot.description ?? null)) patch.description = description;
  if (draft.avatar !== null && !sameAvatar(draft.avatar, bot.avatar)) patch.avatar = draft.avatar;
  return patch;
}

/** Save is offered only for a named bot with at least one real change. */
export function canSaveBotProfile(bot: BotProfile, draft: BotProfileDraft): boolean {
  return draft.name.trim().length > 0 && Object.keys(botProfilePatch(bot, draft)).length > 0;
}

/**
 * Keeps what the user typed, but follows a change made elsewhere (another
 * device, the desktop app) for a field the user has not touched.
 */
export function rebaseUneditedValue<T>(current: T, previous: T, next: T): T {
  return Object.is(current, previous) ? next : current;
}

/** The trimmed new group name, or null when Save would change nothing. */
export function groupRenameValue(group: Pick<OrchestrationGroup, "name">, draft: string) {
  const name = draft.trim();
  return name.length > 0 && name !== group.name ? name : null;
}

/** Bots that can be offered in a group's member list: every bot not archived. */
export function groupCandidateBots(
  bots: ReadonlyArray<OrchestrationBot>,
): ReadonlyArray<OrchestrationBot> {
  return bots.filter((bot) => bot.archivedAt === null);
}

export function isGroupMemberBot(group: OrchestrationGroup, botId: BotId | string): boolean {
  return group.members.some((member) => isGroupBotMember(member) && member.botId === botId);
}

export function isGroupLeadBot(group: OrchestrationGroup, botId: BotId | string): boolean {
  return (
    group.bossBotId === botId ||
    group.members.some(
      (member) => isGroupBotMember(member) && member.botId === botId && member.role === "boss",
    )
  );
}

export type GroupMemberToggle =
  | { readonly kind: "assign" }
  | { readonly kind: "unassign" }
  /** The lead stays until another bot leads. */
  | { readonly kind: "blocked-lead" }
  /** A group keeps at least two active bots. */
  | { readonly kind: "blocked-minimum" };

/**
 * What tapping a bot in the member list does, mirroring the server's
 * `group.member.unassign` rules so the sheet explains a refusal up front.
 */
export function groupMemberToggle(
  group: OrchestrationGroup,
  bots: ReadonlyArray<OrchestrationBot>,
  botId: BotId | string,
): GroupMemberToggle {
  if (!isGroupMemberBot(group, botId)) return { kind: "assign" };
  if (isGroupLeadBot(group, botId)) return { kind: "blocked-lead" };
  const activeMembers = groupChatBots(group, bots);
  const remaining = activeMembers.filter((bot) => bot.id !== botId).length;
  return remaining < 2 ? { kind: "blocked-minimum" } : { kind: "unassign" };
}
