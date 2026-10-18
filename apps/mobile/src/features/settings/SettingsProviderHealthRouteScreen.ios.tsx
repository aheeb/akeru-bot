/**
 * The environment health screens on iPhone as SwiftUI forms: Accounts (provider
 * connections), Image generation, Approvals (local execution), Auto-review, and
 * Needs attention (the bot inbox), where bot failures and memory approvals wait
 * for a decision.
 *
 * @module features/settings/SettingsProviderHealthRouteScreen
 */
import {
  APPROVAL_RULE_ACTION_COPY,
  APPROVAL_RULE_DECISION_LABELS,
} from "@akeru/client-runtime/approval-rules";
import { botInboxItemCopy, botInboxRowAction } from "@akeru/client-runtime/bot-inbox";
import {
  describeDurableFactFailure,
  memoryApprovalMutation,
  type MemoryApprovalIntent,
} from "@akeru/client-runtime/durable-memory";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  APPROVAL_RULE_ACTIONS,
  type ApprovalRule,
  type ApprovalRuleDecision,
  approvalRuleDecision,
  type BotInboxItem,
  type EnvironmentId,
  withApprovalRuleDecision,
} from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  Button,
  ContentUnavailableView,
  DisclosureGroup,
  HStack,
  Image,
  Picker,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowBackground,
  pickerStyle,
  refreshable,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useState } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { relativeTime } from "../../lib/time";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { botInboxEnvironment } from "../../state/botInbox";
import { memoryEnvironment } from "../../state/memory";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { settingsInboxView } from "./botInbox.logic";
import { ImageGenerationSummary } from "./ImageGenerationSummary";
import { ProviderConnections } from "./ProviderConnections";
import type { MobileSettingsHealthTarget } from "./settingsDeepLink";
import { DetailText, FormNote, LoadingRow, StatusFormHost } from "./statusForm.ios";

export type SettingsProviderHealthParams = {
  readonly environmentId: EnvironmentId;
  readonly target: MobileSettingsHealthTarget;
} & Record<string, unknown>;

export function SettingsProviderHealthRouteScreen({
  route,
}: StaticScreenProps<SettingsProviderHealthParams>) {
  const { t } = useMobileI18n();
  const { environmentId, target } = route.params;
  const title =
    target === "bot-inbox"
      ? t("Needs attention")
      : target === "providers"
        ? t("Accounts")
        : target === "image-generation"
          ? t("Image generation")
          : target === "auto-review"
            ? t("Auto-review")
            : t("Approvals");

  return (
    <>
      <NativeStackScreenOptions options={{ title }} />
      {target === "providers" ? (
        <ProviderConnections key={environmentId} environmentId={environmentId} />
      ) : target === "image-generation" ? (
        <ImageGenerationSummary key={environmentId} environmentId={environmentId} />
      ) : target === "local-execution" ? (
        <LocalExecution environmentId={environmentId} />
      ) : target === "auto-review" ? (
        <AutoReview environmentId={environmentId} />
      ) : (
        <BotInbox environmentId={environmentId} />
      )}
    </>
  );
}

const LOCAL_EXECUTION_OPTIONS = ["auto", "approval-required", "full-access"] as const;

type LocalExecutionMode = (typeof LOCAL_EXECUTION_OPTIONS)[number];

/** The same names the chat settings use for these modes. */
function localExecutionLabel(mode: LocalExecutionMode, t: ReturnType<typeof useMobileI18n>["t"]) {
  switch (mode) {
    case "auto":
      return t("Ask for risky actions");
    case "approval-required":
      return t("Ask me first");
    case "full-access":
      return t("Do it without asking");
  }
}

function LocalExecution({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const mode = settings?.localExecutionMode;
  return (
    <StatusFormHost>
      {mode === undefined ? (
        <Section>
          <LoadingRow label={t("Loading…")} />
        </Section>
      ) : (
        <Section footer={<Text>{t("How bots ask before they do things on your computer.")}</Text>}>
          <Picker
            label={t("Approvals")}
            selection={mode}
            onSelectionChange={(value: string) => {
              const option = LOCAL_EXECUTION_OPTIONS.find((entry) => entry === value);
              if (!option || option === mode) return;
              void updateSettings({
                environmentId,
                input: { patch: { localExecutionMode: option } },
              });
            }}
            modifiers={[pickerStyle("inline")]}
          >
            {LOCAL_EXECUTION_OPTIONS.map((option) => (
              <Text key={option} modifiers={[tag(option)]}>
                {localExecutionLabel(option, t)}
              </Text>
            ))}
          </Picker>
        </Section>
      )}
    </StatusFormHost>
  );
}

const APPROVAL_RULE_DECISIONS: ReadonlyArray<ApprovalRuleDecision> = ["allow", "ask"];

/**
 * One row per auto-review action, each a menu of Allow automatically or Ask me
 * first. Writes the same environment setting as the web rule list; choosing an
 * action's default removes its rule.
 */
function AutoReview({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const serverRules = settings?.approvalRules;
  // Shows a change at once; the next settings push from the server replaces it.
  const [optimistic, setOptimistic] = useState<{
    readonly base: ReadonlyArray<ApprovalRule> | undefined;
    readonly rules: ReadonlyArray<ApprovalRule>;
  } | null>(null);
  const rules = optimistic && optimistic.base === serverRules ? optimistic.rules : serverRules;
  return (
    <StatusFormHost>
      {rules === undefined ? (
        <Section>
          <LoadingRow label={t("Loading…")} />
        </Section>
      ) : (
        // One section per action, like iOS Settings: the choice on the row, the
        // explanation underneath, so every row lines up the same way.
        APPROVAL_RULE_ACTIONS.map((action, index) => {
          const copy = APPROVAL_RULE_ACTION_COPY[action];
          const decision = approvalRuleDecision(rules, action);
          const last = index === APPROVAL_RULE_ACTIONS.length - 1;
          return (
            <Section
              key={action}
              footer={
                <Text>
                  {last
                    ? `${t(copy.description)}\n\n${t(
                        "Allow automatically applies when a chat is set to Ask for risky actions or Do it without asking. Ask me first always applies.",
                      )}`
                    : t(copy.description)}
                </Text>
              }
            >
              <Picker
                label={t(copy.label)}
                selection={decision}
                onSelectionChange={(value: string) => {
                  const next = APPROVAL_RULE_DECISIONS.find((entry) => entry === value);
                  if (!next || next === decision) return;
                  Haptics.selectionAsync().catch(() => undefined);
                  const nextRules = withApprovalRuleDecision(rules, action, next);
                  setOptimistic({ base: serverRules, rules: nextRules });
                  void updateSettings({
                    environmentId,
                    input: { patch: { approvalRules: nextRules } },
                  });
                }}
                modifiers={[pickerStyle("menu")]}
              >
                {APPROVAL_RULE_DECISIONS.map((option) => (
                  <Text key={option} modifiers={[tag(option)]}>
                    {t(APPROVAL_RULE_DECISION_LABELS[option])}
                  </Text>
                ))}
              </Picker>
            </Section>
          );
        })
      )}
    </StatusFormHost>
  );
}

function BotInbox({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const query = useEnvironmentQuery(botInboxEnvironment.list({ environmentId, input: {} }));
  const view = settingsInboxView({ error: query.error, data: query.data });
  return (
    <StatusFormHost modifiers={[refreshable(async () => query.refresh())]}>
      {view.kind === "loading" ? (
        <Section>
          <LoadingRow label={t("Loading…")} />
        </Section>
      ) : view.kind === "error" ? (
        <>
          <Section>
            <ContentUnavailableView
              title={t("Couldn't load this list")}
              systemImage="exclamationmark.triangle"
              description={t("Check that this computer is online, then try again.")}
              modifiers={[listRowBackground("clear")]}
            />
          </Section>
          <Section>
            <Button systemImage="arrow.clockwise" label={t("Try again")} onPress={query.refresh} />
          </Section>
        </>
      ) : view.items.length === 0 ? (
        <Section>
          <ContentUnavailableView
            title={t("Nothing open")}
            systemImage="tray"
            description={t("Bot failures and memory approvals appear here.")}
            modifiers={[listRowBackground("clear")]}
          />
        </Section>
      ) : (
        view.items.map((item) => (
          <BotInboxItemSection
            key={item.id}
            environmentId={environmentId}
            item={item}
            onDecided={query.refresh}
          />
        ))
      )}
    </StatusFormHost>
  );
}

/** A failure in plain words; the raw failure text stays under Details. */
function botInboxFailureSummary(item: BotInboxItem, t: ReturnType<typeof useMobileI18n>["t"]) {
  const name = item.botName;
  switch (item.kind) {
    case "silence-watchdog-failure":
      return t("{name} stopped answering in the middle of a task.", { name });
    case "approval-request":
      return t("{name} is waiting for your OK.", { name });
    case "routine-failure":
      return t("One of {name}'s routines didn't finish.", { name });
    case "oauth-expired":
      return t("{name} was signed out of its AI account.", { name });
    case "connector-failure":
      return t("{name} couldn't reach a connected account.", { name });
    case "browser-dead":
      return t("{name}'s web browser stopped working.", { name });
  }
}

function BotInboxItemSection({
  environmentId,
  item,
  onDecided,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: BotInboxItem;
  readonly onDecided: () => void;
}) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const resolveIncident = useAtomCommand(botInboxEnvironment.resolve, { reportFailure: false });
  const mutateFact = useAtomCommand(memoryEnvironment.mutateFact, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const action = botInboxRowAction(item);
  const copy = botInboxItemCopy(item, t);
  const run = async (task: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setError(await task());
    } finally {
      setBusy(false);
    }
  };
  const decideMemory = (intent: MemoryApprovalIntent) =>
    run(async () => {
      const approval = item.memoryApproval;
      if (!approval) return null;
      const result = await mutateFact({
        environmentId,
        input: {
          threadId: approval.sourceThreadId,
          mutation: memoryApprovalMutation(approval, intent),
        },
      });
      if (result._tag === "Failure") {
        return t(describeDurableFactFailure(squashAtomCommandFailure(result)).message);
      }
      // The server closes the inbox item when it records the decision.
      onDecided();
      return null;
    });
  const resolve = () =>
    run(async () => {
      const result = await resolveIncident({ environmentId, input: { id: item.id } });
      return result._tag === "Failure" ? t("Could not resolve this item") : null;
    });
  const memory = action === "memory-approval";

  return (
    <Section
      footer={
        <Text>
          {action === "plugins"
            ? `${copy.nextAction} ${t("Fix this in Plugins on the desktop or web app.")}`
            : copy.nextAction}
        </Text>
      }
    >
      <HStack spacing={12}>
        <Image
          systemName={memory ? "brain" : "exclamationmark.triangle.fill"}
          size={17}
          color={memory ? "secondary" : "orange"}
          modifiers={[frame({ width: 24 })]}
        />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ weight: "semibold" }), lineLimit(1)]}>{item.botName}</Text>
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle("secondary"),
              lineLimit(2),
            ]}
          >
            {memory ? `${copy.kind} · ${item.taskOrRoutine}` : botInboxFailureSummary(item, t)}
          </Text>
        </VStack>
        <Spacer />
        <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
          {relativeTime(item.lastSeenAt)}
        </Text>
      </HStack>
      {memory ? (
        <DetailText label={t("Memory to save")} value={copy.detail} />
      ) : (
        <DisclosureGroup
          label={t("Details")}
          isExpanded={detailsExpanded}
          onIsExpandedChange={setDetailsExpanded}
        >
          <DetailText label={copy.kind} value={item.taskOrRoutine} />
          <DetailText label={t("Last failure")} value={copy.detail} />
        </DisclosureGroup>
      )}
      {copy.sensitive ? <FormNote text={copy.sensitive} /> : null}
      {error ? <FormNote tone="error" text={error} /> : null}
      {memory ? (
        <Button
          systemImage="checkmark.circle"
          label={t("Approve")}
          onPress={() => void decideMemory({ action: "approve" })}
          modifiers={[disabled(busy)]}
        />
      ) : null}
      {memory ? (
        <Button
          role="destructive"
          systemImage="xmark.circle"
          label={t("Reject")}
          onPress={() => void decideMemory({ action: "reject" })}
          modifiers={[disabled(busy)]}
        />
      ) : null}
      {action === "providers" ? (
        <Button
          systemImage="key"
          label={t("Open Accounts")}
          onPress={() =>
            navigation.dispatch(
              StackActions.push("SettingsProviderHealth", { environmentId, target: "providers" }),
            )
          }
        />
      ) : null}
      {/* Repair items keep Resolve so they can be cleared once fixed elsewhere. */}
      {memory ? null : (
        <Button
          systemImage="checkmark"
          label={busy ? t("Resolving…") : t("Resolve")}
          onPress={() => void resolve()}
          modifiers={[disabled(busy)]}
        />
      )}
    </Section>
  );
}
