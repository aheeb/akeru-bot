import { createTranslator } from "@akeru/client-runtime/i18n";
import type { EnvironmentShellState } from "@akeru/client-runtime/state/shell";
import type { EnvironmentId } from "@akeru/contracts";
import * as Option from "effect/Option";

import type { WorkspaceEnvironment, WorkspaceState } from "../../state/workspaceModel";

export interface HomeEmptyState {
  readonly title: string;
  readonly detail: string;
  readonly loading: boolean;
  /** The page offers Try again, which reconnects the saved environments. */
  readonly retry: boolean;
}

type Translate = (message: string, params?: Readonly<Record<string, string | number>>) => string;

const englishTranslate: Translate = createTranslator("en").translate;

/** The full-page state the home list shows when there are no chats to list.
 * Pass the screen's `t` so the copy follows the app language. */
export function deriveHomeEmptyState(props: {
  readonly catalogState: WorkspaceState;
  readonly projectCount: number;
  readonly t?: Translate;
}): HomeEmptyState {
  const { catalogState } = props;
  const t = props.t ?? englishTranslate;
  if (catalogState.isLoadingConnections) {
    return {
      title: t("Loading your computers"),
      detail: t("Checking saved computers on this device."),
      loading: true,
      retry: false,
    };
  }

  if (!catalogState.hasConnections) {
    return {
      title: t("Connect to your computer"),
      detail: t("Connect to Akeru Bot on your computer to chat with your bots."),
      loading: false,
      retry: false,
    };
  }

  if (
    (catalogState.connectionState === "available" ||
      catalogState.connectionState === "offline" ||
      catalogState.connectionState === "error") &&
    !catalogState.hasLoadedShellSnapshot
  ) {
    return {
      title: t("Your computer is offline"),
      detail:
        catalogState.connectionError ??
        t("Make sure Akeru Bot is running on your computer, then try again."),
      loading: false,
      retry: true,
    };
  }

  // The error is the first across all environments, so another environment
  // still connecting or synchronizing keeps the page loading.
  const stillLoading =
    catalogState.hasPendingShellSnapshot || catalogState.hasConnectingEnvironment;

  // The environment is connected but its first snapshot failed. The stream
  // keeps retrying on its own; the page says so and offers a reconnect.
  if (
    !catalogState.hasLoadedShellSnapshot &&
    catalogState.shellSnapshotError !== null &&
    !stillLoading
  ) {
    return {
      title: t("Could not load chats"),
      detail: t("{error} Akeru keeps trying. Try again to reconnect now.", {
        error: catalogState.shellSnapshotError,
      }),
      loading: false,
      retry: true,
    };
  }

  // A connection can report connected a moment before its first snapshot
  // lands; saying "No chats yet" then would be a lie.
  if (
    !catalogState.hasLoadedShellSnapshot &&
    (catalogState.connectionError === null || stillLoading)
  ) {
    return {
      title: t("Connecting to your computer"),
      detail: t("Loading your bots and chats."),
      loading: true,
      retry: false,
    };
  }

  if (props.projectCount === 0 && catalogState.hasLoadedShellSnapshot) {
    return {
      title: t("Almost ready"),
      detail: t(
        "Finish setting up Akeru Bot on your computer, then start chatting with your bots.",
      ),
      loading: false,
      retry: false,
    };
  }

  return {
    title: t("No chats yet"),
    detail: t("Pick a bot to start a chat."),
    loading: false,
    retry: false,
  };
}

/**
 * The environments Try again reconnects. Retry replaces a connected lease, so
 * healthy environments stay out of it. Deliberately disconnected environments
 * reconnect only when nothing else needs recovery, which is the page's
 * "Environment unavailable" case.
 */
export function environmentsToRetry(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  shellStateOf: (environmentId: EnvironmentId) => EnvironmentShellState,
): ReadonlyArray<EnvironmentId> {
  const failing = environments.filter((environment) => {
    if (environment.connectionState === "offline" || environment.connectionState === "error") {
      return true;
    }
    if (environment.connectionState !== "connected") {
      return false;
    }
    const shell = shellStateOf(environment.environmentId);
    return Option.isNone(shell.snapshot) && Option.isSome(shell.error);
  });
  const targets =
    failing.length > 0
      ? failing
      : environments.filter((environment) => environment.connectionState === "available");
  return targets.map((environment) => environment.environmentId);
}
