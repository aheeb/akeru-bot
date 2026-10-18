import {
  type BotLibraryGroupKey,
  botLibraryItemKey,
  botLibraryItemName,
  botLibraryTimeFormat,
  groupBotLibraryItems,
} from "@akeru/client-runtime/bot-library";
import type { AssetResource, BotLibraryItem, EnvironmentId } from "@akeru/contracts";
import { FileTextIcon, MessageSquareTextIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { useI18n } from "../../i18n";
import { useBotLibrary } from "../../state/botLibrary";
import { useThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { listBotChats } from "./botThreadRuntime.logic";
import { useMessageFocusStore } from "./messageFocusStore";
import { useRosterStore } from "./rosterStore";

function useGroupLabel() {
  const { t } = useI18n();
  return (key: BotLibraryGroupKey) => {
    switch (key) {
      case "today":
        return t("Today");
      case "this-week":
        return t("This week");
      case "older":
        return t("Older");
    }
  };
}

/**
 * The images and files from the bot's chats, newest first under Today, This
 * week, and Older. An image opens in the image viewer; a file, or an image's
 * "Show in chat", opens its chat scrolled to the message that carried it.
 */
export function BotLibrarySection(props: {
  readonly botId: string;
  readonly botName: string;
  /** Runs after a chat is opened, such as closing a narrow sheet. */
  readonly onOpenChat?: () => void;
}) {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null ? null : (
    <BotLibraryList {...props} environmentId={environmentId} />
  );
}

function BotLibraryList({
  botId,
  botName,
  environmentId,
  onOpenChat,
}: {
  readonly botId: string;
  readonly botName: string;
  readonly environmentId: EnvironmentId;
  readonly onOpenChat?: () => void;
}) {
  const { t, formatDate } = useI18n();
  const groupLabel = useGroupLabel();
  const shells = useThreadShells();
  const library = useBotLibrary(environmentId, botId);
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const now = new Date();
  const groups = groupBotLibraryItems(library.items, now);
  const images = useMemo(
    () => library.items.filter((item) => item.kind === "image"),
    [library.items],
  );
  const resources = useMemo(
    () => images.map((item): AssetResource => ({ _tag: "attachment", attachmentId: item.id })),
    [images],
  );
  const urls = useAssetUrls(environmentId, resources);
  const urlByKey = new Map(images.map((item, index) => [botLibraryItemKey(item), urls[index]]));

  const showInChat = (item: BotLibraryItem) => {
    useMessageFocusStore
      .getState()
      .requestFocus({ threadId: item.threadId, messageId: item.messageId });
    const newestId = listBotChats(botId, environmentId, shells)[0]?.id ?? null;
    useRosterStore
      .getState()
      .openBotChat(
        botId,
        item.threadId === newestId ? null : item.threadId,
        `/${environmentId}/${item.threadId}`,
      );
    onOpenChat?.();
  };

  const openPreview = (item: BotLibraryItem) =>
    setPreview(
      buildExpandedImagePreview(
        images.map((image) => {
          const url = urlByKey.get(botLibraryItemKey(image));
          return { id: image.id, name: image.name, ...(url ? { previewUrl: url } : {}) };
        }),
        item.id,
      ),
    );

  return (
    <section className="mt-6" data-bot-library="">
      <h3 className="text-sm font-medium">{t("Library")}</h3>
      {library.status === "loading" ? (
        <p className="mt-1 text-sm text-muted-foreground">{t("Loading…")}</p>
      ) : library.status === "failed" ? (
        <div className="mt-1 flex items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>{t("Could not load the Library")}</span>
          <Button variant="ghost" size="sm" onClick={library.refresh}>
            {t("Try again")}
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Images and files from chats with {name} show up here.", { name: botName })}
        </p>
      ) : (
        groups.map((group) => (
          <div key={group.key} className="mt-3" data-bot-library-group={group.key}>
            <h4 className="text-xs font-medium text-muted-foreground">{groupLabel(group.key)}</h4>
            <ul className="mt-1">
              {group.items.map((item) => {
                const url = urlByKey.get(botLibraryItemKey(item)) ?? null;
                const time = formatDate(
                  new Date(item.createdAt),
                  botLibraryTimeFormat(group.key, item.createdAt, now),
                );
                return (
                  <li key={botLibraryItemKey(item)} className="group/library-row relative">
                    {/* Quiet rows like the Chats list: labels line up with the sheet's. */}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={
                        item.kind === "image"
                          ? t("Preview {name}", { name: item.name })
                          : t("Show {name} in chat", { name: item.name })
                      }
                      className="-mx-2 h-10 w-[calc(100%+1rem)] sm:h-9 justify-start gap-3 px-2 font-normal text-foreground"
                      onClick={() => (item.kind === "image" ? openPreview(item) : showInChat(item))}
                    >
                      {item.kind === "image" ? (
                        <span className="size-7 shrink-0 overflow-hidden rounded-md bg-muted">
                          {url ? (
                            <img
                              src={url}
                              alt=""
                              loading="lazy"
                              draggable={false}
                              className="size-full object-cover"
                            />
                          ) : null}
                        </span>
                      ) : (
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
                          <FileTextIcon aria-hidden className="size-4 text-muted-foreground" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate text-left">
                        {botLibraryItemName(item, t("Photo"))}
                      </span>
                      <span
                        className={
                          item.kind === "image"
                            ? "shrink-0 text-xs tabular-nums text-muted-foreground group-hover/library-row:invisible group-focus-within/library-row:invisible"
                            : "shrink-0 text-xs tabular-nums text-muted-foreground"
                        }
                      >
                        {time}
                      </span>
                    </Button>
                    {item.kind === "image" ? (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("Show {name} in chat", { name: item.name })}
                        title={t("Show in chat")}
                        className="invisible absolute top-1/2 right-0 -translate-y-1/2 text-muted-foreground group-hover/library-row:visible group-focus-within/library-row:visible"
                        onClick={() => showInChat(item)}
                      >
                        <MessageSquareTextIcon aria-hidden />
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
      {library.loadingMore ? (
        <div className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner aria-hidden="true" role="presentation" className="size-3.5" />
          {t("Loading more…")}
        </div>
      ) : library.moreFailed ? (
        <Button
          variant="ghost"
          size="sm"
          className="-mx-2 mt-1 w-[calc(100%+1rem)] justify-start px-2 text-muted-foreground"
          onClick={library.refresh}
        >
          {t("Try again")}
        </Button>
      ) : library.nextCursor !== null ? (
        <Button
          variant="ghost"
          size="sm"
          className="-mx-2 mt-1 w-[calc(100%+1rem)] justify-start px-2 text-muted-foreground"
          onClick={library.showMore}
        >
          {t("Show more")}
        </Button>
      ) : null}
      {preview ? (
        <ExpandedImageDialog
          preview={preview}
          environmentId={environmentId}
          onClose={() => setPreview(null)}
        />
      ) : null}
    </section>
  );
}
