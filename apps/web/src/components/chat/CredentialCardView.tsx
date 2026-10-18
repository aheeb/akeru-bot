import {
  chatCardActionRequest,
  type CredentialCardState,
  credentialCardState,
  credentialSubmitInput,
} from "@akeru/client-runtime/chat-cards";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  type ChatCard,
  type ChatCardAction,
  type ChatCardField,
  CREDENTIAL_CARD_DISMISS_ACTION_ID,
  CREDENTIAL_CARD_SAVE_ACTION_ID,
  type OrchestrationMessage,
  type ScopedThreadRef,
} from "@akeru/contracts";
import { CheckIcon, CircleAlertIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { type FormEvent, memo, useId, useState } from "react";

import { useI18n } from "~/i18n";
import { newMessageId } from "~/lib/utils";
import { ensureLocalApi } from "../../localApi";
import { useThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import {
  type CardActionItem,
  CardActionBar,
  CardFieldInput,
  CardSheet,
  CardStatus,
  CardTitle,
} from "./ChatCardChrome";

type AnsweredState = Exclude<CredentialCardState, { kind: "open" }>;

/** The message of a refused `credential.submit`, such as a missing field. */
function failureMessage(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("message" in error)) return null;
  const message = error.message;
  return typeof message === "string" && message.trim().length > 0 ? message.trim() : null;
}

/**
 * A bot's request for a key or login, filled in right in the chat. Values live
 * only in this component's state, masked where secret, and leave through
 * `credential.submit`; once answered, every device shows the outcome alone,
 * never the fields or what was typed.
 */
export const CredentialCardView = memo(function CredentialCardView({
  message,
  card,
  threadRef,
}: {
  readonly message: OrchestrationMessage;
  readonly card: ChatCard;
  readonly threadRef: ScopedThreadRef | undefined;
}) {
  const { t, formatDate } = useI18n();
  const idPrefix = useId();
  const thread = useThreadShell(threadRef ?? null);
  const respondToCard = useAtomCommand(threadEnvironment.respondToCard, { reportFailure: false });
  const submitCredential = useAtomCommand(threadEnvironment.submitCredential, {
    reportFailure: false,
  });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bridges the moment between a saved submit and the card's recorded answer arriving.
  const [submitted, setSubmitted] = useState<AnsweredState | null>(null);
  const recorded = credentialCardState(message.cardResponse);
  const state = recorded.kind === "open" && submitted ? submitted : recorded;
  const answerable = state.kind === "open" && thread !== null && threadRef !== undefined;
  const input = threadRef
    ? credentialSubmitInput({ threadId: threadRef.threadId, message, draft })
    : null;
  const dismissAction = card.actions.find(
    (action) => action.id === CREDENTIAL_CARD_DISMISS_ACTION_ID,
  );

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!threadRef || !input || pendingActionId !== null) return;
    setPendingActionId(CREDENTIAL_CARD_SAVE_ACTION_ID);
    setError(null);
    const result = await submitCredential({ environmentId: threadRef.environmentId, input });
    setPendingActionId(null);
    // Typed values never outlive a submit, refused or not.
    setDraft({});
    if (result._tag === "Failure") {
      setError(failureMessage(squashAtomCommandFailure(result)) ?? t("Couldn't save. Try again."));
      return;
    }
    const outcome = result.value;
    const respondedAt = new Date().toISOString();
    setSubmitted(
      outcome.status === "saved"
        ? { kind: "saved", message: outcome.message, respondedAt }
        : { kind: "failed", message: outcome.message, respondedAt },
    );
  };

  const dismiss = async (action: ChatCardAction) => {
    if (!thread || !threadRef || pendingActionId !== null) return;
    const request = chatCardActionRequest({
      thread,
      message,
      action,
      draft: {},
      replyMessageId: newMessageId(),
    });
    if (!request || request.kind !== "record") return;
    setPendingActionId(action.id);
    const result = await respondToCard({
      environmentId: threadRef.environmentId,
      input: request.input,
    });
    setPendingActionId(null);
    if (result._tag === "Failure") {
      const description = failureMessage(squashAtomCommandFailure(result));
      toastManager.add({
        type: "error",
        title: t("Couldn't complete “{action}”", { action: t("Not now") }),
        ...(description !== null ? { description } : {}),
      });
      return;
    }
    setDraft({});
    setError(null);
  };

  // A link action, such as a provider's key page, opens it and leaves the card unanswered.
  const openLink = (action: ChatCardAction) => {
    if (!action.url) return;
    void ensureLocalApi()
      .shell.openExternal(action.url)
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: t("Couldn't complete “{action}”", { action: action.label }),
          ...(error instanceof Error ? { description: error.message } : {}),
        }),
      );
  };

  const placeholderFor = (field: ChatCardField) =>
    field.secret ? t("Required") : (field.placeholder ?? (field.value ? undefined : t("Required")));

  const busy = pendingActionId !== null;
  // Leading first: Save, then any link such as the provider's key page, then Not now.
  const actions: CardActionItem[] = [
    {
      key: CREDENTIAL_CARD_SAVE_ACTION_ID,
      label: t("Save"),
      role: "primary",
      type: "submit",
      pending: pendingActionId === CREDENTIAL_CARD_SAVE_ACTION_ID,
      disabled: input === null || busy,
    },
    ...card.actions.flatMap((action): CardActionItem[] =>
      action.url
        ? [
            {
              key: action.id,
              label: action.label,
              role: "secondary",
              pending: false,
              disabled: false,
              link: true,
              onPress: () => openLink(action),
            },
          ]
        : [],
    ),
    ...(dismissAction
      ? [
          {
            key: dismissAction.id,
            label: t("Not now"),
            role: "secondary" as const,
            pending: pendingActionId === dismissAction.id,
            disabled: busy,
            onPress: () => void dismiss(dismissAction),
          },
        ]
      : []),
  ];

  const open = state.kind === "open";
  const sheet = (
    <CardSheet
      label={card.title}
      footer={
        !open ? (
          <CredentialCardFooter
            state={state}
            time={formatDate(Date.parse(state.respondedAt), {
              hour: "numeric",
              minute: "2-digit",
            })}
          />
        ) : answerable ? (
          <CardActionBar actions={actions} />
        ) : null
      }
    >
      <CardTitle
        title={card.title}
        body={
          open
            ? [card.body?.trim(), t("Saved on your computer. Never shown in the chat.")]
                .filter(Boolean)
                .join(" ")
            : card.body
        }
        dimmed={state.kind === "dismissed" || state.kind === "replaced"}
      />

      {open
        ? card.fields.map((field) => (
            <div key={field.id} className="flex flex-col gap-1">
              {card.fields.length > 1 ? (
                <label
                  {...(answerable ? { htmlFor: `${idPrefix}-${field.id}` } : {})}
                  className="text-xs text-muted-foreground"
                >
                  {field.label}
                </label>
              ) : null}
              <div className="flex items-center border-b border-foreground/15 py-2 focus-within:border-foreground/40">
                {answerable ? (
                  <CardFieldInput
                    id={`${idPrefix}-${field.id}`}
                    field={field}
                    value={draft[field.id] ?? (field.secret ? "" : field.value)}
                    placeholder={card.fields.length > 1 ? placeholderFor(field) : field.label}
                    secure={field.secret === true}
                    readOnly={busy}
                    onChange={(text) => setDraft((current) => ({ ...current, [field.id]: text }))}
                  />
                ) : (
                  // Never a value here when it can't be answered from this device.
                  <span className="min-w-0 flex-1 text-muted-foreground/60">
                    {placeholderFor(field) ?? "—"}
                  </span>
                )}
              </div>
            </div>
          ))
        : null}
      {open && error ? (
        <p role="alert" className="flex items-start gap-2 text-destructive-foreground">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      ) : null}
    </CardSheet>
  );

  return open ? (
    <form onSubmit={(event) => void save(event)} autoComplete="off">
      {sheet}
    </form>
  ) : (
    sheet
  );
});

function CredentialCardFooter({
  state,
  time,
}: {
  readonly state: AnsweredState;
  readonly time: string;
}) {
  const { t } = useI18n();
  switch (state.kind) {
    case "saved":
      return (
        <CardStatus
          icon={CheckIcon}
          tone="muted"
          label={t("Saved")}
          respondedAt={state.respondedAt}
          time={time}
        />
      );
    case "failed":
      return (
        <CardStatus
          icon={CircleAlertIcon}
          tone="danger"
          label={state.message}
          respondedAt={state.respondedAt}
          time={time}
        />
      );
    case "replaced":
      return (
        <CardStatus
          icon={RefreshCwIcon}
          tone="muted"
          label={t("Replaced by a newer draft")}
          respondedAt={state.respondedAt}
          time={time}
        />
      );
    case "dismissed":
      return (
        <CardStatus
          icon={XIcon}
          tone="muted"
          label={t("Not now")}
          respondedAt={state.respondedAt}
          time={time}
        />
      );
  }
}
