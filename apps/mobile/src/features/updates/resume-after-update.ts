import { useEffect, useRef } from "react";
import { useLinkTo } from "@react-navigation/native";

import { asciiJson, readUtf8Text } from "../../lib/utf8File";

/**
 * An update restart tears down the JavaScript runtime, and the app would come
 * back on Home. The update flow saves the open chat right before restarting,
 * and the next launch opens it again.
 *
 * @module features/updates/resume-after-update
 */

const RESUME_FILE_NAME = "resume-after-update.json";
/** A restart lands within seconds; an older file belongs to a restart that never happened. */
export const RESUME_MAX_AGE_MS = 10 * 60 * 1000;
const CHAT_PATH_PATTERN = /^\/threads\/[^/]+\/[^/]+$/;

interface SavedResume {
  readonly path: string;
  readonly savedAt: number;
}

let currentWorkspacePath: string | null = null;

/** The path to reopen, or null when the saved file is missing, stale, or not a chat. */
export function resumePathFromSaved(value: unknown, now: number): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, savedAt } = value as Partial<SavedResume>;
  if (typeof path !== "string" || typeof savedAt !== "number") return null;
  if (!CHAT_PATH_PATTERN.test(path)) return null;
  if (now - savedAt < 0 || now - savedAt > RESUME_MAX_AGE_MS) return null;
  return path;
}

async function resumeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, RESUME_FILE_NAME);
}

/** Saves the open chat for the next launch. Called by the update flow before it restarts. */
export async function saveResumePathForRestart(): Promise<void> {
  const file = await resumeFile();
  const path = currentWorkspacePath;
  if (path === null || !CHAT_PATH_PATTERN.test(path)) {
    if (file.exists) file.delete();
    return;
  }
  if (!file.exists) file.create();
  file.write(asciiJson({ path, savedAt: Date.now() } satisfies SavedResume));
}

async function takeResumePath(): Promise<string | null> {
  const file = await resumeFile();
  if (!file.exists) return null;
  try {
    return resumePathFromSaved(JSON.parse(await readUtf8Text(file)) as unknown, Date.now());
  } catch {
    return null;
  } finally {
    file.delete();
  }
}

/** Tracks the screen the workspace is on and reopens a chat saved by an update restart. */
export function useResumeAfterUpdate(workspacePathname: string): void {
  const linkTo = useLinkTo();
  const linkToRef = useRef(linkTo);
  linkToRef.current = linkTo;

  useEffect(() => {
    currentWorkspacePath = workspacePathname;
  }, [workspacePathname]);

  useEffect(() => {
    void takeResumePath()
      .then((path) => {
        // A notification tap or link that already opened a chat wins.
        if (path !== null && currentWorkspacePath === "/") linkToRef.current(path);
      })
      .catch(() => undefined);
  }, []);
}
