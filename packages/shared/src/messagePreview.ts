/**
 * One readable line from a message's raw Markdown, for chat lists and
 * notifications: code blocks, images, link targets, headings, bullets, and
 * emphasis markers drop away and whitespace collapses.
 */
export function messagePreviewLine(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
