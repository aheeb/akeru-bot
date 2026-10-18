import {
  type BotAvatar,
  BotId,
  DEFAULT_LOCAL_EXECUTION_MODE,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type EnvironmentId,
  GroupId,
  PLACEHOLDER_THREAD_TITLE,
  type RuntimeMode,
  ThreadId,
} from "@akeru/contracts";
import { useCallback } from "react";

import { seededBlobAvatar } from "../components/BotAvatarView";
import { uuidv4 } from "../lib/uuid";
import { botChatPlacement } from "./botChatPlacement";
import { botEnvironment } from "./bots";
import { useProjects, useServerConfigs, useThreadShells } from "./entities";
import { threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";

export type CreateChatResult =
  | { readonly ok: true; readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
  | { readonly ok: false; readonly reason: "no-project" | "no-model" | "owner" }
  /** The bot or group exists but its first chat did not open; `retry` opens only the chat. */
  | {
      readonly ok: false;
      readonly reason: "chat";
      readonly retry: () => Promise<CreateChatResult>;
    };

export type ChatOwner = { readonly botId: BotId } | { readonly groupId: GroupId };

/**
 * The first chat for a new bot or group, in the environment's most recently
 * used project with a model the server can run.
 */
function useFirstChat() {
  const projects = useProjects();
  const threads = useThreadShells();
  const serverConfigs = useServerConfigs();
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });

  const placement = useCallback(
    (environmentId: EnvironmentId) =>
      botChatPlacement(projects, threads, environmentId, serverConfigs.get(environmentId)),
    [projects, serverConfigs, threads],
  );

  const open = useCallback(
    async (input: {
      readonly environmentId: EnvironmentId;
      readonly owner: ChatOwner;
      readonly runtimeMode: RuntimeMode;
    }): Promise<CreateChatResult> => {
      const { project, modelSelection } = placement(input.environmentId);
      if (!project) return { ok: false, reason: "no-project" };
      if (!modelSelection) return { ok: false, reason: "no-model" };
      const threadId = ThreadId.make(uuidv4());
      const chat = await createThread({
        environmentId: input.environmentId,
        input: {
          threadId,
          projectId: project.id,
          ...input.owner,
          title: PLACEHOLDER_THREAD_TITLE,
          modelSelection,
          runtimeMode: input.runtimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
          createdAt: new Date().toISOString(),
        },
      });
      if (chat._tag === "Failure") {
        return { ok: false, reason: "chat", retry: () => open(input) };
      }
      return { ok: true, environmentId: input.environmentId, threadId };
    },
    [createThread, placement],
  );

  return { placement, open };
}

/**
 * Starts a new chat for an existing bot or group, placed like a new bot's
 * first chat. Also opens the first chat for a bot created elsewhere without one.
 */
export function useStartBotChat() {
  return useFirstChat().open;
}

/**
 * Creates a bot and its first chat, as the roster's New bot does on desktop.
 * The bot learns its job from the first message.
 */
export function useCreateBot() {
  const firstChat = useFirstChat();
  const createBot = useAtomCommand(botEnvironment.create, { reportFailure: false });

  return useCallback(
    async (input: {
      readonly environmentId: EnvironmentId;
      readonly name: string;
      /** Picked in the new-bot sheet; otherwise one is seeded from the bot's id. */
      readonly avatar?: BotAvatar;
    }): Promise<CreateChatResult> => {
      const { project, modelSelection } = firstChat.placement(input.environmentId);
      if (!project) return { ok: false, reason: "no-project" };
      if (!modelSelection) return { ok: false, reason: "no-model" };

      const botId = BotId.make(`bot-${uuidv4()}`);
      const created = await createBot({
        environmentId: input.environmentId,
        input: {
          botId,
          name: input.name.trim(),
          title: "Assistant",
          label: null,
          description: null,
          avatar: input.avatar ?? seededBlobAvatar(botId),
          engine: null,
          sandbox: null,
          runtimeMode: DEFAULT_LOCAL_EXECUTION_MODE,
          usageCap: null,
          groupId: null,
        },
      });
      if (created._tag === "Failure") return { ok: false, reason: "owner" };
      return firstChat.open({
        environmentId: input.environmentId,
        owner: { botId },
        runtimeMode: DEFAULT_LOCAL_EXECUTION_MODE,
      });
    },
    [createBot, firstChat],
  );
}

/**
 * Creates a group chat: the first bot leads and answers first, the rest join
 * as specialists. The chat runs in the lead bot's runtime mode, as on web.
 */
export function useCreateGroup() {
  const firstChat = useFirstChat();
  const createGroup = useAtomCommand(botEnvironment.groups.create, { reportFailure: false });

  return useCallback(
    async (input: {
      readonly environmentId: EnvironmentId;
      readonly name: string;
      readonly botIds: ReadonlyArray<BotId>;
      readonly leadRuntimeMode: RuntimeMode | undefined;
    }): Promise<CreateChatResult> => {
      const [bossBotId, ...specialistBotIds] = input.botIds;
      if (!bossBotId) return { ok: false, reason: "owner" };
      const { project, modelSelection } = firstChat.placement(input.environmentId);
      if (!project) return { ok: false, reason: "no-project" };
      if (!modelSelection) return { ok: false, reason: "no-model" };

      const groupId = GroupId.make(`group-${uuidv4()}`);
      const created = await createGroup({
        environmentId: input.environmentId,
        input: { groupId, name: input.name.trim(), bossBotId, specialistBotIds },
      });
      if (created._tag === "Failure") return { ok: false, reason: "owner" };
      return firstChat.open({
        environmentId: input.environmentId,
        owner: { groupId },
        runtimeMode: input.leadRuntimeMode ?? DEFAULT_LOCAL_EXECUTION_MODE,
      });
    },
    [createGroup, firstChat],
  );
}
