/**
 * Pure pieces of app feedback: which project receives it, the message a
 * coding agent reads, and the queued project chat that carries it.
 *
 * @module features/feedback/feedbackMessage
 */
import type { EnvironmentProject } from "@akeru/client-runtime/state/shell";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  ThreadId,
  type ModelSelection,
  type ServerConfig,
  type SubscriptionProviderStatus,
} from "@akeru/contracts";

import type { TurnCommandMetadata } from "../../lib/commandMetadata";
import type { DraftComposerImageAttachment } from "../../lib/composerImages";
import { buildModelOptions, resolveDefaultableModelSelection } from "../../lib/modelOptions";
import { scopedProjectKey } from "../../lib/scopedEntities";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";

export function feedbackProjectKey(project: EnvironmentProject): string {
  return scopedProjectKey(project.environmentId, project.id);
}

function isAkeruProject(project: EnvironmentProject): boolean {
  const folder = project.workspaceRoot.split("/").findLast(Boolean) ?? "";
  return /akeru/i.test(project.title) || /akeru/i.test(folder);
}

/**
 * The project feedback goes to: the last one picked on this device while it
 * still exists, else the Akeru repo when there is one. Never an arbitrary
 * project: with neither, the person picks one before feedback can be sent.
 */
export function chooseFeedbackProject(
  projects: ReadonlyArray<EnvironmentProject>,
  storedProjectKey: string | null | undefined,
): EnvironmentProject | null {
  if (storedProjectKey) {
    const stored = projects.find((project) => feedbackProjectKey(project) === storedProjectKey);
    if (stored) return stored;
  }
  return projects.find(isAkeruProject) ?? null;
}

/**
 * The model a new chat in this project starts on, chosen the way the new-chat
 * sheet chooses it: the project's last usable model, else the server default,
 * else any model that can run.
 */
export function resolveFeedbackModelSelection(
  config: ServerConfig | null | undefined,
  project: EnvironmentProject,
  subscriptionStatuses?: ReadonlyArray<SubscriptionProviderStatus>,
): ModelSelection | null {
  const projectDefault = resolveDefaultableModelSelection(
    config,
    project.defaultModelSelection,
    subscriptionStatuses,
  );
  if (projectDefault) return projectDefault;
  const options = buildModelOptions(config, null, subscriptionStatuses);
  return (
    options.find((option) => option.isDefault && option.disabledReason === null)?.selection ??
    options.find((option) => option.disabledReason === null)?.selection ??
    null
  );
}

export interface FeedbackContext {
  /** The route the user was on, e.g. "Thread · /threads/env/thread". */
  readonly screen: string;
  readonly appName: string;
  readonly appVersion: string;
  /** The running over-the-air update, or null for the bundle the build shipped with. */
  readonly updateId: string | null;
  readonly iosVersion: string;
}

/** The user's words, then what a coding agent needs to find, fix, and ship the change. */
export function buildFeedbackMessageText(text: string, context: FeedbackContext): string {
  return [
    text.trim(),
    "",
    "---",
    "Feedback from the Akeru iPhone app.",
    `Screen: ${context.screen}`,
    `App: ${context.appName} ${context.appVersion} · update ${context.updateId ?? "built-in"} · iOS ${context.iosVersion}`,
    "Fix this in the iPhone app, check it in the iOS Simulator, then publish the fix with `vp run mobile:ota:publish` so the phone gets it on its next cold start. Skip publishing if the fix needs a native rebuild and say so instead.",
  ].join("\n");
}

/** A queued new project chat in the project checkout, with full access. */
export function buildFeedbackQueuedMessage(input: {
  readonly project: EnvironmentProject;
  readonly text: string;
  readonly modelSelection: ModelSelection;
  readonly attachments: ReadonlyArray<DraftComposerImageAttachment>;
  readonly metadata: TurnCommandMetadata;
}): QueuedThreadMessage {
  const { project, metadata } = input;
  return {
    environmentId: project.environmentId,
    threadId: ThreadId.make(metadata.threadId),
    messageId: MessageId.make(metadata.messageId),
    commandId: CommandId.make(metadata.commandId),
    text: input.text,
    attachments: input.attachments,
    modelSelection: input.modelSelection,
    runtimeMode: "full-access",
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    creation: {
      projectId: project.id,
      projectTitle: project.title,
      projectCwd: project.workspaceRoot,
      workspaceMode: "local",
      branch: null,
      worktreePath: null,
    },
    createdAt: metadata.createdAt,
  };
}

interface RouteStateLike {
  readonly index?: number;
  readonly routes: ReadonlyArray<{ readonly name: string; readonly state?: unknown }>;
}

function isRouteStateLike(value: unknown): value is RouteStateLike {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { routes?: unknown }).routes)
  );
}

/** The focused route chain plus the path, e.g. "SettingsSheet › Settings · /settings". */
export function describeFeedbackScreen(state: unknown, pathname: string | null): string {
  const names: string[] = [];
  let current: unknown = state;
  while (isRouteStateLike(current) && current.routes.length > 0) {
    const route = current.routes[current.index ?? current.routes.length - 1];
    if (!route) break;
    names.push(route.name);
    current = route.state;
  }
  const chain = names.join(" › ");
  if (!pathname) return chain || "unknown";
  return chain ? `${chain} · ${pathname}` : pathname;
}
