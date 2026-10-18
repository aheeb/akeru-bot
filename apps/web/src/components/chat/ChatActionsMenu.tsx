import { useAtomValue } from "@effect/atom-react";
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { scopedThreadKey } from "@akeru/client-runtime/environment";
import { threadReplyAt } from "@akeru/client-runtime/state/thread-unread";
import type { ScopedThreadRef } from "@akeru/contracts";
import {
  ArchiveIcon,
  CircleDotIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  RefreshCwIcon,
  SquarePenIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { registerChatPaletteActions, type ChatPaletteAction } from "../../chatActionsRegistry";
import { type ChatActions, useChatActions } from "../../hooks/useChatActions";
import { useI18n } from "../../i18n";
import { resolveShortcutCommand } from "../../keybindings";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import {
  readEnvironmentSupportsPinning,
  readEnvironmentSupportsTitleRegeneration,
  useThreadShell,
} from "../../state/entities";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useUiStateStore } from "../../uiStateStore";
import { AppIcon } from "../ui/app-icon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { resolveChatMenuState, type ChatMenuState, watchChatVisits } from "./chatActions.logic";

/** Starts a fresh chat with the open bot. Groups keep a single chat, so they pass none. */
export interface NewChatControl {
  readonly canStart: boolean;
  readonly start: () => Promise<boolean>;
}

/**
 * Marks the open chat as seen while the page is visible and focused. It runs
 * when the chat opens, when a turn finishes, and when the page comes back into
 * view, not after Mark unread, so the chat stays unread until the user leaves
 * the chat or the window and comes back.
 */
export function useMarkChatVisited(threadRef: ScopedThreadRef | null): void {
  const shell = useThreadShell(threadRef);
  const completedAt = shell ? threadReplyAt(shell) : null;
  const markThreadVisited = useUiStateStore((state) => state.markThreadVisited);
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  useEffect(() => {
    if (!threadKey) return;
    return watchChatVisits({
      page: document,
      window,
      completedAt,
      now: () => new Date(),
      markVisited: (visitedAt) => markThreadVisited(threadKey, visitedAt),
    });
  }, [completedAt, markThreadVisited, threadKey]);
}

/** The open chat's palette rows, in the order its header menu lists them. */
export function buildChatPaletteActions({
  threadRef,
  state,
  newChat,
  actions,
  t,
  openRename,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly state: ChatMenuState | null;
  readonly newChat: NewChatControl | null;
  readonly actions: ChatActions;
  readonly t: ReturnType<typeof useI18n>["t"];
  readonly openRename: () => void;
}): ChatPaletteAction[] {
  const list: ChatPaletteAction[] = [];
  if (newChat?.canStart) {
    list.push({
      id: "new",
      title: t("New chat"),
      searchTerms: ["new chat", "fresh", "start over"],
      shortcutCommand: "chat.new",
      run: async () => {
        await newChat.start();
      },
    });
  }
  if (!threadRef || !state) return list;
  list.push({
    id: "rename",
    title: t("Rename chat"),
    searchTerms: ["rename", "title"],
    run: openRename,
  });
  if (state.supports.titleRegeneration && !state.isRegeneratingTitle) {
    list.push({
      id: "regenerate-title",
      title: t("Regenerate title"),
      searchTerms: ["regenerate", "title"],
      run: async () => {
        await actions.regenerateTitle(threadRef);
      },
    });
  }
  if (state.supports.pinning) {
    list.push(
      state.isPinned
        ? {
            id: "unpin",
            title: t("Unpin chat"),
            searchTerms: ["unpin"],
            run: async () => {
              await actions.unpin(threadRef);
            },
          }
        : {
            id: "pin",
            title: t("Pin chat"),
            searchTerms: ["pin"],
            run: async () => {
              await actions.pin(threadRef);
            },
          },
    );
  }
  if (state.canMarkUnread) {
    list.push({
      id: "mark-unread",
      title: t("Mark unread"),
      searchTerms: ["unread"],
      run: () => actions.markUnread(threadRef),
    });
  }
  if (state.canArchive) {
    list.push({
      id: "archive",
      title: t("Archive chat"),
      searchTerms: ["archive"],
      run: async () => {
        await actions.archive(threadRef);
      },
    });
  }
  list.push({
    id: "delete",
    title: t("Delete chat"),
    searchTerms: ["delete", "remove"],
    run: async () => {
      await actions.delete(threadRef);
    },
  });
  return list;
}

/**
 * The open chat's state and its menu in the chat header: rename, regenerate
 * the title, pin, mark unread, archive, and delete. The same actions are
 * published to the command palette, and the `chat.new` shortcut runs here
 * while the chat is open.
 */
export function ChatActionsMenu({
  threadRef,
  newChat = null,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly newChat?: NewChatControl | null;
}) {
  const { t } = useI18n();
  const actions = useChatActions();
  const shell = useThreadShell(threadRef);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const lastVisitedAt = useUiStateStore((state) =>
    threadRef ? state.threadLastVisitedAtById[scopedThreadKey(threadRef)] : undefined,
  );
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");

  const state = useMemo(
    () =>
      threadRef && shell
        ? resolveChatMenuState({
            shell,
            lastVisitedAt,
            supports: {
              pinning: readEnvironmentSupportsPinning(threadRef.environmentId),
              titleRegeneration: readEnvironmentSupportsTitleRegeneration(threadRef.environmentId),
            },
          })
        : null,
    [lastVisitedAt, shell, threadRef],
  );

  const openRename = useCallback(() => {
    if (!shell) return;
    setDraftTitle(shell.title);
    setRenaming(true);
  }, [shell]);

  const paletteActions = useMemo(
    () =>
      buildChatPaletteActions({
        threadRef,
        state,
        newChat,
        actions,
        t,
        openRename,
      }),
    [actions, newChat, openRename, state, t, threadRef],
  );

  const registryOwner = useRef({});
  useEffect(
    () => registerChatPaletteActions(registryOwner.current, paletteActions),
    [paletteActions],
  );

  const newChatTarget = useRef(newChat);
  newChatTarget.current = newChat;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      // Shortcut recording and open dialogs keep their keystrokes; chat actions
      // only answer keys pressed in the chat itself.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture], [role='dialog'], [role='alertdialog']")
      ) {
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        context: { modelPickerOpen: isModelPickerOpen() },
      });
      if (command !== "chat.new") return;
      const control = newChatTarget.current;
      if (!control) return;
      event.preventDefault();
      event.stopPropagation();
      if (control.canStart) void control.start();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);

  // A bot with no chat yet has nothing to act on; its first message starts one.
  if (!threadRef || !shell || !state) return null;

  return (
    <>
      {state.isPinned ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                role="img"
                aria-label={t("Pinned")}
                className="flex size-7 items-center justify-center text-muted-foreground"
              />
            }
          >
            <PinIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{t("Pinned")}</TooltipPopup>
        </Tooltip>
      ) : null}
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("Chat actions")}
                    data-testid="chat-actions-trigger"
                  />
                }
              />
            }
          >
            <AppIcon icon={MoreHorizontalIcon} />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{t("Chat actions")}</TooltipPopup>
        </Tooltip>
        <MenuPopup align="end" data-testid="chat-actions-menu">
          {newChat ? (
            <MenuItem disabled={!newChat.canStart} onClick={() => void newChat.start()}>
              <SquarePenIcon />
              {t("New chat")}
            </MenuItem>
          ) : null}
          <MenuItem onClick={openRename}>
            <PencilIcon />
            {t("Rename chat")}
          </MenuItem>
          {state.supports.titleRegeneration ? (
            <MenuItem
              disabled={state.isRegeneratingTitle}
              onClick={() => void actions.regenerateTitle(threadRef)}
            >
              <RefreshCwIcon />
              {state.isRegeneratingTitle ? t("Regenerating…") : t("Regenerate title")}
            </MenuItem>
          ) : null}
          <MenuSeparator />
          {state.supports.pinning ? (
            state.isPinned ? (
              <MenuItem onClick={() => void actions.unpin(threadRef)}>
                <PinOffIcon />
                {t("Unpin chat")}
              </MenuItem>
            ) : (
              <MenuItem onClick={() => void actions.pin(threadRef)}>
                <PinIcon />
                {t("Pin chat")}
              </MenuItem>
            )
          ) : null}
          <MenuItem disabled={!state.canMarkUnread} onClick={() => actions.markUnread(threadRef)}>
            <CircleDotIcon />
            {t("Mark unread")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem disabled={!state.canArchive} onClick={() => void actions.archive(threadRef)}>
            <ArchiveIcon />
            {t("Archive chat")}
          </MenuItem>
          <MenuItem variant="destructive" onClick={() => void actions.delete(threadRef)}>
            <Trash2Icon />
            {t("Delete chat")}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogPopup className="max-w-md" bottomStickOnMobile={false}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const title = draftTitle.trim();
              if (!title) return;
              setRenaming(false);
              if (title !== shell.title) void actions.rename(threadRef, title);
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("Rename chat")}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <Input
                autoFocus
                aria-label={t("Chat title")}
                maxLength={200}
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.currentTarget.value)}
              />
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={draftTitle.trim().length === 0}>
                {t("Save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </>
  );
}
