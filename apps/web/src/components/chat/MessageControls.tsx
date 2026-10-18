import {
  MESSAGE_REACTION_OPTIONS,
  type MessageReactionOption,
} from "@akeru/client-runtime/message-reactions";
import { CheckIcon, CopyIcon, ReplyIcon, SmilePlusIcon } from "lucide-react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { formatChatTimestampTooltip, formatShortTimestamp } from "~/timestampFormat";
import { useI18n } from "~/i18n";
import { ReplyPlaybackControls, type ReplyPlaybackControlsProps } from "./ReplyPlaybackControls";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export {
  MESSAGE_REACTION_OPTIONS,
  type MessageReactionOption,
  reactionOptionFromEmoji,
  selectedReactionForPerson,
} from "@akeru/client-runtime/message-reactions";
export {
  buildReplyPrompt,
  findReplySourceMessageId,
  type MessageReplyTarget,
  type ParsedReplyPrompt,
  parseReplyPrompt,
} from "@akeru/client-runtime/message-replies";

export function MessageControls(props: {
  readonly copyText: string;
  readonly align?: "start" | "end";
  /** Pull the first control left by its inner padding so its glyph sits on the text edge. */
  readonly flushStart?: boolean;
  readonly selectedReaction?: MessageReactionOption | null;
  readonly onReply?: () => void;
  readonly onReactionChange?: (reaction: MessageReactionOption | null) => void;
  readonly readAloud?: ReplyPlaybackControlsProps;
  /** When the message was sent; shown as a quiet time at the bar's outer end. */
  readonly sentAt?: string;
}) {
  const { t } = useI18n();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const sentTime = props.sentAt ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            className="px-1.5 text-xs tabular-nums text-muted-foreground"
            dateTime={props.sentAt}
          />
        }
      >
        {formatShortTimestamp(props.sentAt, timestampFormat)}
      </TooltipTrigger>
      <TooltipPopup side="top">
        {formatChatTimestampTooltip(props.sentAt, timestampFormat)}
      </TooltipPopup>
    </Tooltip>
  ) : null;
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: "message",
    timeout: 1200,
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: t("Failed to copy message"),
        description: error.message,
      });
    },
  });
  const chooseReaction = (next: MessageReactionOption) => {
    const value = props.selectedReaction === next ? null : next;
    props.onReactionChange?.(value);
  };

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-0.5",
        props.align === "end" && "justify-end",
        // Read aloud leads with an xs text button (8px to its icon); otherwise an
        // icon-xs button (6px, 5px from sm).
        props.flushStart && (props.readAloud ? "-ms-2" : "-ms-1.5 sm:-ms-[5px]"),
      )}
      data-message-controls="true"
    >
      {props.align === "end" ? sentTime : null}
      {props.readAloud ? <ReplyPlaybackControls {...props.readAloud} /> : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={isCopied ? t("Copied") : t("Copy message")}
              size="icon-xs"
              variant="ghost"
              onClick={() => copyToClipboard(props.copyText)}
            />
          }
        >
          {isCopied ? (
            <CheckIcon className="size-3.5 text-primary" />
          ) : (
            <CopyIcon className="size-3.5" />
          )}
        </TooltipTrigger>
        <TooltipPopup side="top">{isCopied ? t("Copied") : t("Copy")}</TooltipPopup>
      </Tooltip>
      {props.onReply ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label={t("Reply to message")}
                size="icon-xs"
                variant="ghost"
                onClick={props.onReply}
              />
            }
          >
            <ReplyIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="top">{t("Reply")}</TooltipPopup>
        </Tooltip>
      ) : null}
      {props.onReactionChange ? (
        <Menu>
          <Tooltip>
            <TooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button
                      aria-label={
                        props.selectedReaction
                          ? t("Change reaction, {emoji} selected", {
                              emoji: props.selectedReaction,
                            })
                          : t("React")
                      }
                      size="icon-xs"
                      variant="ghost"
                    />
                  }
                />
              }
            >
              {props.selectedReaction ? (
                <span className="text-xl [font-family:'Apple_Color_Emoji','Segoe_UI_Emoji',sans-serif]">
                  {props.selectedReaction}
                </span>
              ) : (
                <SmilePlusIcon className="size-3.5" />
              )}
            </TooltipTrigger>
            <TooltipPopup side="top">{t("React")}</TooltipPopup>
          </Tooltip>
          {/* Sits clear of the message it decorates, so the picker never covers the text
              being reacted to. Picking the selected emoji again removes the reaction. */}
          <MenuPopup
            align={props.align === "end" ? "end" : "start"}
            className="min-w-0 p-1.5"
            side="top"
            sideOffset={8}
          >
            <div aria-label={t("Choose a reaction")} className="flex gap-1" role="group">
              {MESSAGE_REACTION_OPTIONS.map((option) => (
                <Button
                  key={option}
                  aria-label={
                    props.selectedReaction === option
                      ? t("Remove {emoji}", { emoji: option })
                      : t("React {emoji}", { emoji: option })
                  }
                  aria-pressed={props.selectedReaction === option}
                  className="size-11 text-2xl sm:size-11 sm:text-2xl [font-family:'Apple_Color_Emoji','Segoe_UI_Emoji',sans-serif]"
                  size="icon-sm"
                  variant={props.selectedReaction === option ? "secondary" : "ghost"}
                  onClick={() => chooseReaction(option)}
                >
                  {option}
                </Button>
              ))}
            </div>
          </MenuPopup>
        </Menu>
      ) : null}
      {props.align === "end" ? null : sentTime}
    </div>
  );
}
