/**
 * A bot's request for a key or login, filled in right in the chat. Typed
 * values stay in this component's state, masked where secret, and leave only
 * through `credential.submit`. Once answered, every device shows the outcome
 * alone.
 *
 * @module features/threads/ThreadCredentialCard
 */
import { type CredentialCardState, credentialCardState } from "@akeru/client-runtime/chat-cards";
import {
  type ChatCard,
  type ChatCardAction,
  type ChatCardField,
  CREDENTIAL_CARD_DISMISS_ACTION_ID,
  type OrchestrationMessage,
} from "@akeru/contracts";
import * as Haptics from "expo-haptics";
import { memo, type ReactNode, useCallback, useRef, useState } from "react";
import { Alert, View } from "react-native";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useThemeColor } from "../../lib/useThemeColor";
import type { ThreadCredentialSubmitHandler } from "../../state/use-thread-credential-submit";

import { CardFieldInput } from "./CardFieldInput";
import {
  type CardActionItem,
  CardActionBar,
  CardSheet,
  CardStatus,
  CardTitle,
} from "./ThreadCardChrome";
import type { ThreadCardActionHandler } from "./ThreadCardMessage";

type AnsweredState = Exclude<CredentialCardState, { kind: "open" }>;

/** Every masked field has a value; plain fields fall back to the bot's prefill. */
function canSubmit(card: ChatCard, values: Readonly<Record<string, string>>): boolean {
  return card.fields.every((field) => !field.secret || (values[field.id] ?? "").trim().length > 0);
}

export const ThreadCredentialCard = memo(function ThreadCredentialCard(props: {
  readonly message: OrchestrationMessage;
  readonly card: ChatCard;
  readonly timestampLabel: string;
  readonly onAction?: ThreadCardActionHandler | undefined;
  readonly onSubmitCredential?: ThreadCredentialSubmitHandler | undefined;
  readonly children?: ReactNode;
}) {
  const { t } = useMobileI18n();
  const { card, message } = props;
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  // Set on the tap itself, so a double tap cannot save or dismiss twice
  // before the pending state renders.
  const inFlightRef = useRef(false);
  // Bridges the moment between a saved submit and the card's recorded answer arriving.
  const [submitted, setSubmitted] = useState<AnsweredState | null>(null);
  const dangerColor = String(useThemeColor("--color-danger-foreground"));
  const recorded = credentialCardState(message.cardResponse);
  const state = recorded.kind === "open" && submitted ? submitted : recorded;
  const dismissAction = card.actions.find(
    (action) => action.id === CREDENTIAL_CARD_DISMISS_ACTION_ID,
  );
  const canAnswer = state.kind === "open" && props.onSubmitCredential !== undefined;
  const placeholderOf = useCallback(
    (field: ChatCardField) =>
      field.secret
        ? t("Required")
        : (field.placeholder ?? (field.value ? undefined : t("Required"))),
    [t],
  );

  // A link action, such as a provider's key page, opens it and leaves the card unanswered.
  const openLink = async (action: ChatCardAction) => {
    if (!action.url) return;
    void Haptics.selectionAsync();
    if (!(await tryOpenExternalUrl(action.url, "chat-card"))) {
      Alert.alert(t("Couldn't complete “{action}”", { action: action.label }));
    }
  };

  const ready = canSubmit(card, values) && !saving && !dismissing;
  const valueOf = (field: ChatCardField) => values[field.id] ?? (field.secret ? "" : field.value);

  const save = async () => {
    if (!ready || !props.onSubmitCredential || inFlightRef.current) return;
    inFlightRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSaving(true);
    setError(null);
    let result: Awaited<ReturnType<typeof props.onSubmitCredential>>;
    try {
      result = await props.onSubmitCredential(message, values);
    } finally {
      inFlightRef.current = false;
      setSaving(false);
    }
    // Typed values never outlive a submit, refused or not.
    setValues({});
    if (!result.ok) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(result.message);
      return;
    }
    const { outcome } = result;
    void Haptics.notificationAsync(
      outcome.status === "saved"
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    );
    const respondedAt = new Date().toISOString();
    setSubmitted(
      outcome.status === "saved"
        ? { kind: "saved", message: outcome.message, respondedAt }
        : { kind: "failed", message: outcome.message, respondedAt },
    );
  };

  const dismiss = async () => {
    if (!props.onAction || !dismissAction || dismissing || inFlightRef.current) return;
    inFlightRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDismissing(true);
    try {
      await props.onAction(message, dismissAction, {});
    } finally {
      inFlightRef.current = false;
      setDismissing(false);
    }
  };

  // Leading first: Save, then any link such as the provider's key page, then Not now.
  const actions: CardActionItem[] = [
    {
      key: "save",
      label: t("Save"),
      role: "primary",
      pending: saving,
      disabled: !ready,
      onPress: () => void save(),
    },
    ...card.actions.flatMap((action): CardActionItem[] =>
      action.url
        ? [
            {
              key: action.id,
              label: action.label,
              role: "secondary",
              pending: false,
              disabled: saving,
              link: true,
              onPress: () => void openLink(action),
            },
          ]
        : [],
    ),
    ...(dismissAction && props.onAction
      ? [
          {
            key: dismissAction.id,
            label: t("Not now"),
            role: "secondary" as const,
            pending: dismissing,
            disabled: dismissing || saving,
            onPress: () => void dismiss(),
          },
        ]
      : []),
  ];

  return (
    <CardSheet
      below={props.children}
      footer={
        state.kind !== "open" ? (
          <CredentialCardFooter state={state} timestampLabel={props.timestampLabel} />
        ) : canAnswer ? (
          <CardActionBar actions={actions} />
        ) : null
      }
    >
      <CardTitle
        title={card.title}
        body={
          state.kind === "open"
            ? [card.body?.trim(), t("Saved on your computer. Never shown in the chat.")]
                .filter(Boolean)
                .join(" ")
            : card.body
        }
        dimmed={state.kind === "dismissed" || state.kind === "replaced"}
      />

      {state.kind === "open"
        ? card.fields.map((field, index) => (
            <View key={field.id} className="gap-1">
              {card.fields.length > 1 ? (
                <Text className="text-[13px] text-foreground-muted">{field.label}</Text>
              ) : null}
              <View className="flex-row items-center border-b border-foreground/15 py-2">
                {canAnswer ? (
                  <CardFieldInput
                    field={field}
                    value={valueOf(field)}
                    placeholder={card.fields.length > 1 ? placeholderOf(field) : field.label}
                    secure={field.secret === true}
                    editable={!saving}
                    onChange={(text) => setValues((current) => ({ ...current, [field.id]: text }))}
                    onSubmitEditing={
                      index === card.fields.length - 1 ? () => void save() : undefined
                    }
                  />
                ) : (
                  // Never a value here when it can't be answered from this device.
                  <Text className="min-w-0 flex-1 text-[15px] text-foreground-tertiary">
                    {placeholderOf(field) ?? "—"}
                  </Text>
                )}
              </View>
            </View>
          ))
        : null}
      {state.kind === "open" && error ? (
        <View accessibilityRole="alert" className="flex-row items-start gap-2">
          <SymbolView
            name="exclamationmark.circle.fill"
            size={14}
            tintColor={dangerColor}
            style={{ marginTop: 1 }}
          />
          <Text className="min-w-0 flex-1 text-[14px] leading-[18px] text-danger-foreground">
            {error}
          </Text>
        </View>
      ) : null}
    </CardSheet>
  );
});

function CredentialCardFooter(props: {
  readonly state: AnsweredState;
  readonly timestampLabel: string;
}) {
  const { t } = useMobileI18n();
  const { state } = props;
  switch (state.kind) {
    case "saved":
      return (
        <CardStatus
          symbol="checkmark"
          tone="muted"
          label={t("Saved")}
          timestampLabel={props.timestampLabel}
        />
      );
    case "failed":
      return (
        <CardStatus
          symbol="exclamationmark.circle"
          tone="danger"
          label={state.message}
          timestampLabel={props.timestampLabel}
        />
      );
    case "replaced":
      return (
        <CardStatus
          symbol="arrow.triangle.2.circlepath"
          tone="muted"
          label={t("Replaced by a newer draft")}
          timestampLabel={props.timestampLabel}
        />
      );
    case "dismissed":
      return (
        <CardStatus
          symbol="xmark"
          tone="muted"
          label={t("Not now")}
          timestampLabel={props.timestampLabel}
        />
      );
  }
}
