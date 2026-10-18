import type { MarkdownNode } from "react-native-nitro-markdown/headless";
import { describe, expect, it } from "vite-plus/test";

import { nativeMarkdownDocumentChunks } from "./nativeMarkdownText";

const paragraph = (beg: number, content: string): MarkdownNode => ({
  type: "paragraph",
  beg,
  end: beg + content.length,
  children: [{ type: "text", beg, end: beg + content.length, content }],
});

const codeBlock = (beg: number, content: string): MarkdownNode => ({
  type: "code_block",
  beg,
  end: beg + content.length + 8,
  content,
});

const documentOf = (...children: MarkdownNode[]): MarkdownNode => ({ type: "document", children });

describe("nativeMarkdownDocumentChunks", () => {
  it("keeps chunk keys while a streamed reply grows", () => {
    const before = nativeMarkdownDocumentChunks(
      documentOf(paragraph(0, "Intro"), codeBlock(7, "let a"), paragraph(22, "Then")),
    );
    const after = nativeMarkdownDocumentChunks(
      documentOf(paragraph(0, "Intro"), codeBlock(7, "let a = 1"), paragraph(26, "Then more")),
    );
    expect(after.map((chunk) => chunk.key)).toEqual(
      before.map((chunk, index) => (index === 2 ? "selectable:26" : chunk.key)),
    );
    expect(before.map((chunk) => chunk.key)).toEqual([
      "selectable:0",
      "rich:code_block:7",
      "selectable:22",
    ]);
  });

  it("keys the trailing chunk by its start only", () => {
    const short = nativeMarkdownDocumentChunks(documentOf(paragraph(0, "Hel")));
    const long = nativeMarkdownDocumentChunks(documentOf(paragraph(0, "Hello there")));
    expect(long[0]?.key).toBe(short[0]?.key);
  });
});
