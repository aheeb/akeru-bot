import type { HomeProjectScope } from "./homeThreadList";

export type ProjectChatEntry =
  | { readonly screen: "NewTask"; readonly params: { readonly incomingShareId?: string } }
  | {
      readonly screen: "NewTaskDraft";
      readonly params: {
        readonly environmentId: string;
        readonly projectId: string;
        readonly title: string;
        readonly incomingShareId?: string;
      };
    };

/**
 * The first screen of a new project chat. With exactly one project there is
 * nothing to choose, so the chat opens on the draft for that project.
 */
export function projectChatEntry(
  scopes: ReadonlyArray<HomeProjectScope>,
  incomingShareId?: string,
): ProjectChatEntry {
  const share = incomingShareId ? { incomingShareId } : {};
  const only = scopes.length === 1 ? scopes[0]?.representative : undefined;
  if (!only) return { screen: "NewTask", params: share };
  return {
    screen: "NewTaskDraft",
    params: {
      environmentId: String(only.environmentId),
      projectId: String(only.id),
      title: only.title,
      ...share,
    },
  };
}
