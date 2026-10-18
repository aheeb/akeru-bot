import { useCallback, useRef, useState } from "react";
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from "../ComposerPromptEditor";
import { DISCONNECTED_COMPOSER_PLACEHOLDER } from "../../composerPlaceholder";

// The prompt preview is the real composer editor and the code preview uses the
// same font tokens as code in replies, so what each row shows is what the app
// renders.

const EMPTY_TERMINAL_CONTEXTS: ReadonlyArray<never> = [];
const EMPTY_SKILLS: ReadonlyArray<never> = [];

const PROMPT_PREVIEW_TEXT = "Plan a relaxed Saturday in Lisbon with a long lunch and one museum.";

function noop() {}

/** A live composer editor: type in it to feel the family and size. */
export function PromptFontPreview() {
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const [prompt, setPrompt] = useState(PROMPT_PREVIEW_TEXT);
  const [cursor, setCursor] = useState(PROMPT_PREVIEW_TEXT.length);
  const onChange = useCallback((nextValue: string, nextCursor: number) => {
    setPrompt(nextValue);
    setCursor(nextCursor);
  }, []);
  return (
    <div className="mt-1 mb-2 rounded-lg border border-border bg-card px-3 py-2">
      <ComposerPromptEditor
        editorRef={editorRef}
        value={prompt}
        cursor={cursor}
        terminalContexts={EMPTY_TERMINAL_CONTEXTS}
        skills={EMPTY_SKILLS}
        disabled={false}
        placeholder={DISCONNECTED_COMPOSER_PLACEHOLDER}
        className="max-h-40 min-h-12"
        onRemoveTerminalContext={noop}
        onChange={onChange}
        onPaste={noop}
      />
    </div>
  );
}

const CODE_PREVIEW_TEXT = [
  "// Split a dinner bill four ways",
  "const total = 186.4;",
  "const tip = total * 0.18;",
  "const perPerson = (total + tip) / 4;",
].join("\n");

/** A code block the way a reply shows one, in the chosen code font and size. */
export function CodeFontPreview() {
  return (
    <pre className="mt-1 mb-2 overflow-x-auto rounded-lg border border-border bg-[var(--code-background)] px-3 py-2 text-[length:var(--font-size-code,0.8125rem)] leading-relaxed text-[var(--code-foreground)]">
      <code>{CODE_PREVIEW_TEXT}</code>
    </pre>
  );
}
