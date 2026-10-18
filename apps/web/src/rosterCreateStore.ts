import { create } from "zustand";

export type RosterCreateKind = "bot" | "group";

/**
 * Which roster create dialog is open. The roster's create menu and the command
 * palette both open it, so it lives above either of them.
 */
export const useRosterCreateStore = create<{ readonly open: RosterCreateKind | null }>(() => ({
  open: null,
}));

export function openRosterCreate(kind: RosterCreateKind): void {
  useRosterCreateStore.setState({ open: kind });
}

export function closeRosterCreate(): void {
  useRosterCreateStore.setState({ open: null });
}
