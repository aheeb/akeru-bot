import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", () => ({ useLinkTo: () => () => undefined }));

import { RESUME_MAX_AGE_MS, resumePathFromSaved } from "./resume-after-update";

const NOW = 1_800_000_000_000;

describe("resumePathFromSaved", () => {
  it("reopens a chat saved just before the restart", () => {
    expect(
      resumePathFromSaved({ path: "/threads/env-1/thread-1", savedAt: NOW - 2_000 }, NOW),
    ).toBe("/threads/env-1/thread-1");
  });

  it("ignores a save older than a restart could take", () => {
    expect(
      resumePathFromSaved(
        { path: "/threads/env-1/thread-1", savedAt: NOW - RESUME_MAX_AGE_MS - 1 },
        NOW,
      ),
    ).toBeNull();
  });

  it("ignores screens that are not a chat", () => {
    expect(resumePathFromSaved({ path: "/", savedAt: NOW }, NOW)).toBeNull();
    expect(resumePathFromSaved({ path: "/settings/usage", savedAt: NOW }, NOW)).toBeNull();
    expect(
      resumePathFromSaved({ path: "/threads/env-1/thread-1/files", savedAt: NOW }, NOW),
    ).toBeNull();
  });

  it("ignores a damaged file", () => {
    expect(resumePathFromSaved(null, NOW)).toBeNull();
    expect(resumePathFromSaved({ path: 42, savedAt: NOW }, NOW)).toBeNull();
    expect(resumePathFromSaved({ path: "/threads/a/b", savedAt: NOW + 60_000 }, NOW)).toBeNull();
  });
});
