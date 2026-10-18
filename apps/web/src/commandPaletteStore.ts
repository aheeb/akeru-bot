import { create } from "zustand";

interface CommandPaletteState {
  readonly open: boolean;
  /** The query a fresh palette starts with, such as a roster search handed over. */
  readonly initialQuery: string;
  readonly setOpen: (open: boolean) => void;
  readonly toggle: () => void;
}

export const useCommandPaletteStore = create<CommandPaletteState>((set) => ({
  open: false,
  initialQuery: "",
  setOpen: (open) => set(open ? { open } : { open, initialQuery: "" }),
  toggle: () => set((state) => (state.open ? { open: false, initialQuery: "" } : { open: true })),
}));

/** Opens the command palette already searching for `query`, so its chat and message results show. */
export function openCommandPaletteSearch(query: string): void {
  useCommandPaletteStore.setState({ open: true, initialQuery: query });
}
