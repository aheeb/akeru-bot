import { EnvironmentId, MessageId, ThreadId, type BotLibraryItem } from "@akeru/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ library: vi.fn() }));

vi.mock("../../state/botLibrary", () => ({ useBotLibrary: state.library }));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => EnvironmentId.make("environment-1"),
}));
vi.mock("../../state/entities", () => ({ useThreadShells: () => [] }));
vi.mock("../../assets/assetUrls", () => ({
  useAssetUrls: (_environmentId: unknown, resources: ReadonlyArray<unknown>) =>
    resources.map(() => "https://env.example.test/attachment"),
}));

import { BotLibrarySection } from "./BotLibrarySection";

const item = (id: string, kind: "image" | "file", createdAt: string): BotLibraryItem => ({
  id,
  kind,
  name: kind === "image" ? `${id}.png` : `${id}.pdf`,
  mimeType: kind === "image" ? "image/png" : "application/pdf",
  sizeBytes: 100,
  threadId: ThreadId.make("thread-1"),
  messageId: MessageId.make(`message-${id}`),
  createdAt,
  author: "bot",
});

const libraryState = (overrides: Record<string, unknown> = {}) => ({
  status: "ready",
  items: [],
  cursors: [],
  nextCursor: null,
  loadingMore: false,
  moreFailed: false,
  showMore: vi.fn(),
  refresh: vi.fn(),
  ...overrides,
});

const render = () => renderToStaticMarkup(<BotLibrarySection botId="bot-1" botName="Akeru" />);

describe("BotLibrarySection", () => {
  beforeEach(() => state.library.mockReset());

  it("explains an empty Library and reports a failed read", () => {
    state.library.mockReturnValueOnce(libraryState());
    expect(render()).toContain("Images and files from chats with Akeru show up here.");
    state.library.mockReturnValueOnce(libraryState({ status: "failed" }));
    expect(render()).toContain("Could not load the Library");
  });

  it("groups images and files by when they arrived and offers older pages", () => {
    const now = new Date();
    const lastYear = new Date(now.getFullYear() - 1, 0, 15).toISOString();
    state.library.mockReturnValueOnce(
      libraryState({
        items: [
          item("today-photo", "image", now.toISOString()),
          item("old-brief", "file", lastYear),
        ],
        nextCursor: "next",
      }),
    );
    const markup = render();
    expect(markup).toContain('data-bot-library-group="today"');
    expect(markup).toContain('data-bot-library-group="older"');
    expect(markup).toContain("Preview today-photo.png");
    expect(markup).toContain("Show old-brief.pdf in chat");
    expect(markup).toContain('src="https://env.example.test/attachment"');
    expect(markup).toContain("Show more");
  });
});
