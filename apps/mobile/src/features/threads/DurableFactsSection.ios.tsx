/**
 * Saved facts on iPhone, as a SwiftUI form section: a segmented scope picker,
 * one row per fact with its details in secondary text, an actions menu, and
 * swipe actions for Pin and Delete like Mail and Reminders.
 *
 * Presentation only: the Memory screen owns the query, the chosen scope, the
 * edit draft, and the delete confirmation.
 *
 * @module features/threads/DurableFactsSection
 */
import {
  DURABLE_MEMORY_APPROVAL_LABELS,
  DURABLE_MEMORY_DELETION_LABELS,
  DURABLE_MEMORY_INSPECT_SCOPES,
  DURABLE_MEMORY_SCOPE_LABELS,
  type DurableFactAction,
  type DurableFactIntent,
  type DurableFactPolicy,
  type DurableMemoryExportScope,
  type DurableMemoryFact,
  canSaveDurableFactEdit,
  durableFactActions,
  durableFactBotsLabel,
  durableFactMoveScopes,
  durableFactReadOnlyReason,
  durableFactSourceLabel,
} from "@akeru/client-runtime/durable-memory";
import type { AkeruMemoryTargetScope } from "@akeru/contracts";
import {
  Button,
  HStack,
  Image,
  Menu,
  Picker,
  ProgressView,
  Section,
  Spacer,
  SwipeActions,
  Text,
  TextField,
  useNativeState,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  labelsHidden,
  lineLimit,
  pickerStyle,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { ComponentProps } from "react";
import { PlatformColor } from "react-native";

import { useMobileI18n } from "../../lib/i18n";

type MobileI18n = ReturnType<typeof useMobileI18n>;
type SystemImage = NonNullable<ComponentProps<typeof Image>["systemName"]>;

const SYSTEM_BLUE = PlatformColor("systemBlue");

const TIME_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

const MOVE_SYMBOLS: Readonly<Record<AkeruMemoryTargetScope, SystemImage>> = {
  private: "lock",
  bot: "person.crop.circle",
  project: "folder",
  group: "person.3",
  workspace: "building.2",
};

function formatTime(value: string, i18n: MobileI18n) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : i18n.formatDate(date, TIME_FORMAT);
}

function factStatus(fact: DurableMemoryFact, i18n: MobileI18n) {
  return [
    i18n.t(DURABLE_MEMORY_APPROVAL_LABELS[fact.approvalState]),
    fact.deletionState === "active"
      ? null
      : i18n.t(DURABLE_MEMORY_DELETION_LABELS[fact.deletionState]),
    fact.pinned ? i18n.t("Pinned") : null,
  ]
    .filter((part) => part !== null)
    .join(i18n.t(", "));
}

export interface DurableFactsSectionProps {
  readonly scope: DurableMemoryExportScope;
  readonly onScopeChange: (scope: DurableMemoryExportScope) => void;
  readonly facts: ReadonlyArray<DurableMemoryFact> | null;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly currentThreadId: string;
  readonly currentBotId: string | null;
  readonly threadTitles: ReadonlyMap<string, string>;
  readonly botNames: ReadonlyMap<string, string>;
  /** `null` while operate access is still resolving: actions stay hidden. */
  readonly policy: DurableFactPolicy | null;
  readonly failure: string | null;
  readonly busyRootId: string | null;
  readonly editing: { readonly rootId: string; readonly draft: string } | null;
  readonly onIntent: (fact: DurableMemoryFact, intent: DurableFactIntent) => void;
  readonly onStartEdit: (fact: DurableMemoryFact) => void;
  readonly onDraftChange: (draft: string) => void;
  readonly onCancelEdit: () => void;
  readonly onRequestDelete: (fact: DurableMemoryFact) => void;
}

export function DurableFactsSection(props: DurableFactsSectionProps) {
  const i18n = useMobileI18n();
  const { t } = i18n;
  const readOnlyReason = props.policy ? durableFactReadOnlyReason(props.policy) : null;
  const scopeOption = DURABLE_MEMORY_INSPECT_SCOPES.find((option) => option.scope === props.scope);
  const footer = [
    scopeOption ? t(scopeOption.description) : null,
    readOnlyReason && !props.error ? t(readOnlyReason) : null,
    t("Export or import saved facts from the desktop or web app."),
  ]
    .filter((part) => part !== null)
    .join(" ");

  return (
    <Section title={t("Saved facts")} footer={<Text>{footer}</Text>}>
      <Picker
        label={t("Saved facts")}
        selection={props.scope}
        onSelectionChange={(scope) => props.onScopeChange(scope as DurableMemoryExportScope)}
        modifiers={[pickerStyle("segmented"), labelsHidden()]}
      >
        {DURABLE_MEMORY_INSPECT_SCOPES.map((option) => (
          <Text key={option.scope} modifiers={[tag(option.scope)]}>
            {t(option.label)}
          </Text>
        ))}
      </Picker>
      {props.error ? (
        <Text modifiers={[foregroundStyle("secondary")]}>
          {t("Saved facts could not be loaded. Check the connection and try again.")}
        </Text>
      ) : props.isPending && !props.facts ? (
        <HStack spacing={10}>
          <ProgressView />
          <Text modifiers={[foregroundStyle("secondary")]}>{t("Loading saved facts…")}</Text>
        </HStack>
      ) : props.facts && props.facts.length === 0 ? (
        <Text modifiers={[foregroundStyle("secondary")]}>{t("No saved facts here yet.")}</Text>
      ) : null}
      {props.failure ? <Text modifiers={[foregroundStyle("red")]}>{props.failure}</Text> : null}
      {props.error
        ? null
        : (props.facts ?? []).map((fact) => {
            const actions = props.policy ? durableFactActions(fact, props.policy) : [];
            const editing =
              props.editing?.rootId === fact.rootId && actions.includes("edit")
                ? props.editing
                : null;
            return editing ? (
              <FactEditor
                key={fact.rootId}
                fact={fact}
                draft={editing.draft}
                busy={props.busyRootId !== null}
                onDraftChange={props.onDraftChange}
                onSave={() => props.onIntent(fact, { action: "edit", fact: editing.draft })}
                onCancel={props.onCancelEdit}
              />
            ) : (
              <FactRow
                key={fact.rootId}
                fact={fact}
                actions={actions}
                props={props}
                saving={props.busyRootId === fact.rootId}
                i18n={i18n}
              />
            );
          })}
    </Section>
  );
}

function FactRow(input: {
  readonly fact: DurableMemoryFact;
  readonly actions: ReadonlyArray<DurableFactAction>;
  readonly props: DurableFactsSectionProps;
  readonly saving: boolean;
  readonly i18n: MobileI18n;
}) {
  const { fact, actions, props, saving, i18n } = input;
  const { t } = i18n;
  const busy = props.busyRootId !== null;
  const source = durableFactSourceLabel(
    fact,
    { currentThreadId: props.currentThreadId, threadTitles: props.threadTitles },
    i18n,
  );
  const bots =
    durableFactBotsLabel(
      fact,
      { currentBotId: props.currentBotId, botNames: props.botNames },
      i18n,
    ) ?? t("none");
  const created = formatTime(fact.createdAt, i18n);
  const updated = formatTime(fact.updatedAt, i18n);
  const secondary = [font({ textStyle: "footnote" }), foregroundStyle("secondary")];
  const pinAction = actions.find((action) => action === "pin" || action === "unpin");
  const canDelete = actions.includes("delete");

  return (
    <SwipeActions>
      <HStack spacing={12} alignment="top">
        <VStack alignment="leading" spacing={3}>
          <Text
            modifiers={[foregroundStyle(fact.deletionState === "active" ? "primary" : "secondary")]}
          >
            {fact.fact}
          </Text>
          {fact.supersededFact ? (
            <Text modifiers={[...secondary, lineLimit(2)]}>
              {t("Replaced: {fact}", { fact: fact.supersededFact })}
            </Text>
          ) : null}
          <Text modifiers={secondary}>
            {`${t(DURABLE_MEMORY_SCOPE_LABELS[fact.scope])} · ${factStatus(fact, i18n)}`}
          </Text>
          <Text modifiers={secondary}>
            {source === null
              ? t("Bots: {bots}", { bots })
              : t("From {source} · Bots: {bots}", { source, bots })}
          </Text>
          <Text modifiers={secondary}>
            {t("Created {created} · Updated {updated}", { created, updated })}
          </Text>
          {saving ? <Text modifiers={secondary}>{t("Saving…")}</Text> : null}
        </VStack>
        <Spacer />
        {actions.length > 0 ? (
          <Menu
            label={<Image systemName="ellipsis.circle" size={20} color={SYSTEM_BLUE} />}
            modifiers={[
              buttonStyle("borderless"),
              disabled(busy),
              accessibilityLabel(t("Fact actions")),
            ]}
          >
            <FactMenuItems fact={fact} actions={actions} props={props} t={t} />
          </Menu>
        ) : null}
      </HStack>
      {pinAction ? (
        <SwipeActions.Actions edge="leading">
          <Button
            label={pinAction === "pin" ? t("Pin") : t("Unpin")}
            systemImage={pinAction === "pin" ? "pin" : "pin.slash"}
            onPress={() => props.onIntent(fact, { action: pinAction })}
            modifiers={[tint("orange"), disabled(busy)]}
          />
        </SwipeActions.Actions>
      ) : null}
      {canDelete ? (
        // Delete asks first, so it skips the destructive role that animates the row away.
        <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
          <Button
            label={t("Delete")}
            systemImage="trash"
            onPress={() => props.onRequestDelete(fact)}
            modifiers={[tint("red"), disabled(busy)]}
          />
        </SwipeActions.Actions>
      ) : null}
    </SwipeActions>
  );
}

function FactMenuItems(input: {
  readonly fact: DurableMemoryFact;
  readonly actions: ReadonlyArray<DurableFactAction>;
  readonly props: DurableFactsSectionProps;
  readonly t: MobileI18n["t"];
}) {
  const { fact, actions, props, t } = input;
  const policy = props.policy;
  return (
    <>
      {actions.map((action) => {
        switch (action) {
          case "edit":
            return (
              <Button
                key="edit"
                label={t("Edit")}
                systemImage="pencil"
                onPress={() => props.onStartEdit(fact)}
              />
            );
          case "pin":
            return (
              <Button
                key="pin"
                label={t("Pin")}
                systemImage="pin"
                onPress={() => props.onIntent(fact, { action: "pin" })}
              />
            );
          case "unpin":
            return (
              <Button
                key="unpin"
                label={t("Unpin")}
                systemImage="pin.slash"
                onPress={() => props.onIntent(fact, { action: "unpin" })}
              />
            );
          case "move":
            return policy
              ? durableFactMoveScopes(fact, policy).map((option) => (
                  <Button
                    key={`move:${option.scope}`}
                    label={t(option.label)}
                    systemImage={MOVE_SYMBOLS[option.scope]}
                    onPress={() => props.onIntent(fact, { action: "move", scope: option.scope })}
                  />
                ))
              : null;
          case "approve":
            return (
              <Button
                key="approve"
                label={t("Approve")}
                systemImage="checkmark.circle"
                onPress={() => props.onIntent(fact, { action: "approve" })}
              />
            );
          case "reject":
            return (
              <Button
                key="reject"
                label={t("Reject")}
                systemImage="xmark.circle"
                onPress={() => props.onIntent(fact, { action: "reject" })}
              />
            );
          case "forget":
            return (
              <Button
                key="forget"
                label={t("Forget")}
                systemImage="eye.slash"
                onPress={() => props.onIntent(fact, { action: "forget" })}
              />
            );
          case "delete":
            return (
              <Button
                key="delete"
                role="destructive"
                label={t("Delete")}
                systemImage="trash"
                onPress={() => props.onRequestDelete(fact)}
              />
            );
        }
      })}
    </>
  );
}

/** The fact being edited: its text field, then Save and Cancel as plain rows. */
function FactEditor(props: {
  readonly fact: DurableMemoryFact;
  readonly draft: string;
  readonly busy: boolean;
  readonly onDraftChange: (draft: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}) {
  const { t } = useMobileI18n();
  const text = useNativeState(props.draft);
  return (
    <>
      <TextField
        text={text}
        axis="vertical"
        autoFocus
        onTextChange={props.onDraftChange}
        modifiers={[
          lineLimit({ min: 2, max: 8 }),
          disabled(props.busy),
          accessibilityLabel(t("Edit fact")),
        ]}
      />
      <HStack>
        <Button
          label={t("Cancel")}
          onPress={props.onCancel}
          modifiers={[buttonStyle("borderless"), tint(SYSTEM_BLUE), disabled(props.busy)]}
        />
        <Spacer />
        <Button
          onPress={props.onSave}
          modifiers={[
            buttonStyle("borderless"),
            tint(SYSTEM_BLUE),
            disabled(props.busy || !canSaveDurableFactEdit(props.fact, props.draft)),
          ]}
        >
          <Text modifiers={[font({ weight: "semibold" })]}>
            {props.busy ? t("Saving…") : t("Save")}
          </Text>
        </Button>
      </HStack>
    </>
  );
}
