import { routineApprovalSummary } from "@akeru/client-runtime/routines";
import { approvalHeading, approvalSubject } from "./approvalText";
import {
  AKERU_CREATE_ROUTINE_TOOL_NAME,
  AKERU_PRODUCT_FEEDBACK_TOOL_NAME,
  type ApprovalRequestId,
  type ProviderApprovalDecision,
  type ProviderApprovalOption,
} from "@akeru/contracts";
import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/AppText";
import { cn } from "../../lib/cn";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import type { PendingApproval } from "../../lib/threadActivity";

export interface PendingApprovalCardProps {
  readonly approval: PendingApproval;
  /** The bot asking, so the heading reads "Ada wants to send a message". */
  readonly botName?: string | null;
  readonly respondingApprovalId: ApprovalRequestId | null;
  readonly onRespond: (
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const { t, formatDate } = useMobileI18n();
  const iconColor = String(useThemeColor("--color-foreground-secondary"));
  const defaultOptions = [
    { decision: "accept", label: t("Allow once") },
    { decision: "acceptForSession", label: t("Allow in this chat") },
    { decision: "decline", label: t("Decline") },
  ] satisfies ReadonlyArray<ProviderApprovalOption>;
  const feedbackOptions = [
    { decision: "decline", label: t("Cancel") },
  ] satisfies ReadonlyArray<ProviderApprovalOption>;
  const isProductFeedback = props.approval.toolName === AKERU_PRODUCT_FEEDBACK_TOOL_NAME;
  // A routine approval shows what the bot proposes, so it is never approved blind.
  const routine =
    props.approval.toolName === AKERU_CREATE_ROUTINE_TOOL_NAME
      ? routineApprovalSummary(props.approval.args, t, formatDate)
      : null;
  const options = isProductFeedback ? feedbackOptions : (props.approval.options ?? defaultOptions);
  const heading = isProductFeedback
    ? t("Review product feedback")
    : routine
      ? typeof (props.approval.args as { routineId?: unknown } | undefined)?.routineId === "string"
        ? t("Review routine changes")
        : t("Review routine")
      : approvalHeading(props.approval, props.botName, t);
  // The raw command, path, or arguments, folded behind "Details" so the
  // heading carries the plain words.
  const subject = isProductFeedback || routine ? null : approvalSubject(props.approval);
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null);
  const showDetails = openDetailsId === props.approval.requestId;
  // Opaque for the same reason as PendingUserInputCard: nothing blurs the feed
  // behind this card, so a translucent surface bleeds messages through it.
  // Styled like a chat card: the leading action is the filled pill.
  return (
    <View className="overflow-hidden rounded-[22px] border border-border bg-card">
      <View className="flex-row items-center gap-2.5 px-4 pb-2 pt-3.5">
        <View className="size-8 items-center justify-center rounded-full bg-subtle-strong">
          <SymbolView
            name={routine ? "clock.arrow.circlepath" : "checkmark.shield.fill"}
            size={15}
            tintColor={iconColor}
          />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="font-t3-medium text-[12px] text-foreground-muted" numberOfLines={1}>
            {props.approval.appName && !routine && !isProductFeedback
              ? `${t("Approval needed")} · ${props.approval.appName}`
              : t("Approval needed")}
          </Text>
          <Text className="font-t3-bold text-[15px]" numberOfLines={2}>
            {heading}
          </Text>
        </View>
      </View>
      {routine ? (
        <View className="gap-1 px-4 pb-3">
          <Text className="font-t3-bold text-[15px]">{routine.name}</Text>
          {routine.schedule ? (
            <Text className="text-[13px] text-foreground-muted">{routine.schedule}</Text>
          ) : null}
          {routine.instructions ? (
            <Text
              className="text-[14px] leading-[20px] text-foreground-secondary"
              numberOfLines={6}
            >
              {routine.instructions}
            </Text>
          ) : null}
        </View>
      ) : isProductFeedback ? (
        props.approval.detail ? (
          <Text className="px-4 pb-3 text-[14px] leading-[20px] text-foreground-secondary">
            {t("Open Akeru Bot on web or desktop to review this feedback draft.")}
          </Text>
        ) : null
      ) : subject ? (
        <View className="mx-4 mb-3">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDetails }}
            accessibilityLabel={showDetails ? t("Hide details") : t("Show details")}
            className="flex-row items-center gap-1.5 self-start py-1 active:opacity-70"
            onPress={() => setOpenDetailsId(showDetails ? null : props.approval.requestId)}
          >
            <Text className="font-t3-medium text-[13px] text-foreground-muted">{t("Details")}</Text>
            <SymbolView
              name={showDetails ? "chevron.up" : "chevron.down"}
              size={11}
              tintColor={iconColor}
              type="monochrome"
            />
          </Pressable>
          {showDetails ? (
            <View className="mt-1 rounded-[12px] bg-subtle px-3 py-2.5">
              <Text
                className="font-mono text-[13px] leading-[19px] text-foreground-secondary"
                numberOfLines={12}
                selectable
              >
                {subject}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
      <View className="flex-row flex-wrap justify-end gap-2 border-t border-border-subtle p-3">
        {[...options].reverse().map((option) => {
          const style =
            option.decision === "accept"
              ? "primary"
              : option.decision === "decline" || option.decision === "cancel"
                ? "destructive"
                : "secondary";
          const busy = props.respondingApprovalId === props.approval.requestId;
          return (
            <Pressable
              key={option.decision}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              className={cn(
                "h-10 items-center justify-center rounded-full px-4 active:opacity-70",
                style === "primary" && "bg-primary",
                style === "secondary" && "bg-subtle-strong",
                busy && "opacity-50",
              )}
              disabled={busy}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                void props.onRespond(props.approval.requestId, option.decision);
              }}
            >
              <Text
                className={cn(
                  "text-[15px]",
                  style === "primary" && "font-t3-bold text-primary-foreground",
                  style === "secondary" && "font-t3-medium text-foreground",
                  style === "destructive" && "font-t3-medium text-danger-foreground",
                )}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
