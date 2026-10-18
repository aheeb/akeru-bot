import { computerKeyAction } from "@akeru/client-runtime/state/computer-viewer";
import type { ComputerAction } from "@akeru/contracts";

/**
 * Turns the iPhone keyboard into computer input. The viewer keeps a local
 * buffer with the caret pinned to its end, so every edit is a change at the
 * end: removed characters become BackSpace presses and new characters are
 * typed. Autocorrect, dictation, paste, and one-time-code autofill all arrive
 * as such edits.
 */

/** The contract's limit for one typed chunk. */
export const COMPUTER_TYPE_LIMIT = 4096;

export type ComputerNamedKey = "Enter" | "Backspace" | "Tab" | "Escape";

/** The xdotool-style key action web sends for the same key. */
export function computerNamedKeyAction(key: ComputerNamedKey): ComputerAction {
  // Named keys always map, so the null branch is unreachable.
  return (
    computerKeyAction({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false }) ?? {
      _tag: "key",
      key,
    }
  );
}

/** Actions that turn the computer's copy of `previous` into `next`. */
export function computerTextChangeActions(previous: string, next: string): ComputerAction[] {
  // Code points, so an emoji is never split into half a surrogate pair.
  const before = Array.from(previous);
  const after = Array.from(next);
  let shared = 0;
  while (shared < before.length && shared < after.length && before[shared] === after[shared]) {
    shared += 1;
  }
  const actions: ComputerAction[] = [];
  for (let index = shared; index < before.length; index += 1) {
    actions.push(computerNamedKeyAction("Backspace"));
  }
  let chunk = "";
  for (const character of after.slice(shared)) {
    if (chunk.length + character.length > COMPUTER_TYPE_LIMIT) {
      actions.push({ _tag: "type", text: chunk });
      chunk = "";
    }
    chunk += character;
  }
  if (chunk.length > 0) actions.push({ _tag: "type", text: chunk });
  return actions;
}

/**
 * A key press the text diff cannot see. Backspace on an empty buffer deletes
 * text that was already on the computer; with text buffered, the text change
 * that follows carries it instead.
 */
export function computerKeyPressAction(key: string, buffer: string): ComputerAction | null {
  if (key === "Backspace" && buffer.length === 0) return computerNamedKeyAction("Backspace");
  return null;
}
