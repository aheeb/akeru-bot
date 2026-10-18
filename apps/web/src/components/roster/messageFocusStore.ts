import { create } from "zustand";

/** A message to bring into view the next time its chat is on screen. */
export interface MessageFocusRequest {
  readonly threadId: string;
  readonly messageId: string;
}

/**
 * One pending "show this message" request, made where the chat is not on
 * screen yet (the bot's Library). The chat view takes it once that thread's
 * messages are loaded, loads earlier history until the message appears, and
 * settles the request whether or not the message was found.
 */
export const useMessageFocusStore = create<{
  readonly request: MessageFocusRequest | null;
  readonly requestFocus: (request: MessageFocusRequest) => void;
  readonly settle: (request: MessageFocusRequest) => void;
}>((set, get) => ({
  request: null,
  requestFocus: (request) => set({ request }),
  settle: (request) => {
    if (get().request === request) set({ request: null });
  },
}));
