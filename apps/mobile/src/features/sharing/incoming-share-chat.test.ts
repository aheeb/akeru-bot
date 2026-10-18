import { describe, expect, it } from "vite-plus/test";

import { incomingShareComposerContent, incomingShareEntryRoute } from "./incoming-share-chat";
import type { IncomingShareDraft } from "./incoming-share-model";

const share: IncomingShareDraft = {
  schemaVersion: 1,
  id: "share-1",
  createdAt: "2026-10-16T10:00:00.000Z",
  text: "Look at this\n\nhttps://example.com/post",
  attachments: [
    {
      id: "share-1:image:0",
      type: "image",
      name: "Photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 3,
      dataUrl: "data:image/jpeg;base64,YWJj",
      previewUri: "data:image/jpeg;base64,YWJj",
    },
  ],
  warnings: [],
};

describe("incomingShareEntryRoute", () => {
  it("starts a fresh share with the bot picker", () => {
    expect(incomingShareEntryRoute(share)).toBe("bot-picker");
  });

  it("resumes a share already reserved by a project draft in that project chat", () => {
    expect(
      incomingShareEntryRoute({
        ...share,
        destination: { environmentId: "environment-local", projectId: "project-1" },
      }),
    ).toBe("project-chat");
  });
});

describe("incomingShareComposerContent", () => {
  it("carries text, links, images, and the share id into the chat draft", () => {
    expect(incomingShareComposerContent(share)).toEqual({
      text: "Look at this\n\nhttps://example.com/post",
      attachments: share.attachments,
      sourceShareId: "share-1",
    });
  });
});
