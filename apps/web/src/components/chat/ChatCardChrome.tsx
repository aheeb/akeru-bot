/**
 * The shared look of chat cards, kept quiet like Grok Bot's chat and in step
 * with the mobile card: a plain sheet with a title, short "To …" lines and the
 * text itself, and the actions under the sheet: one solid pill for the main
 * action, plain words for the rest.
 */
import type { ChatCardField } from "@akeru/contracts";
import { ArrowUpRightIcon, type LucideIcon, PencilIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { Spinner } from "../ui/spinner";

const ADDRESS_FIELD = /^(?:to|cc|bcc)$/i;

const supportsFieldSizing = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

/**
 * A card in the chat: the sheet, then `footer` (actions or the answered status)
 * under it. A touch narrower than a long reply, so it reads as an object.
 */
export function CardSheet(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}) {
  return (
    <section aria-label={props.label} className="mt-1 w-full max-w-md" data-testid="chat-card">
      <div className="flex flex-col gap-2 rounded-[18px] border border-foreground/10 bg-card px-4 py-3.5 text-sm">
        {props.children}
      </div>
      {props.footer}
    </section>
  );
}

/** The card's title, with an optional explanation under it and a trailing note such as "Edited". */
export function CardTitle(props: {
  readonly title: string;
  readonly body?: string | undefined;
  readonly badge?: string | null | undefined;
  readonly dimmed?: boolean;
}) {
  const body = props.body?.trim();
  return (
    <header className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <h3
          className={cn(
            "min-w-0 flex-1 text-base leading-snug font-semibold break-words",
            props.dimmed && "text-muted-foreground",
          )}
        >
          {props.title}
        </h3>
        {props.badge ? (
          <span className="shrink-0 text-xs text-muted-foreground">{props.badge}</span>
        ) : null}
      </div>
      {body ? (
        <p className="leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
          {body}
        </p>
      ) : null}
    </header>
  );
}

/** A short "To lena@example.com" line: the label muted, the value in the text color. */
export function CardKeyValue(props: {
  readonly label: string;
  /** Set when the line holds an input, so a click on the label focuses it. */
  readonly htmlFor?: string | undefined;
  readonly children: ReactNode;
}) {
  const Label = props.htmlFor ? "label" : "span";
  return (
    <div className="flex min-h-[22px] items-center gap-1.5">
      <Label
        {...(props.htmlFor ? { htmlFor: props.htmlFor } : {})}
        className="max-w-[45%] shrink-0 truncate text-muted-foreground"
      >
        {cardKeyLabel(props.label)}
      </Label>
      {props.children}
    </div>
  );
}

/** A key label without its trailing colon, since the value follows on the same line. */
export function cardKeyLabel(label: string): string {
  return label.replace(/[:：]\s*$/, "");
}

/** A full-width separator inside the sheet. */
export function CardDivider() {
  return <div aria-hidden className="my-1 h-px shrink-0 bg-foreground/10" />;
}

/**
 * A card field edited right in the chat: no box around it, it reads as plain
 * text until focused. Multiline fields grow with their text instead of
 * scrolling.
 */
export function CardFieldInput(props: {
  readonly id: string;
  readonly field: ChatCardField;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly secure?: boolean;
  readonly readOnly?: boolean;
  readonly onChange: (text: string) => void;
}) {
  const { field } = props;
  const address = ADDRESS_FIELD.test(field.id);
  const plain = props.secure === true || address;
  const textInputProps = {
    id: props.id,
    "aria-label": field.label,
    value: props.value,
    placeholder: props.placeholder,
    readOnly: props.readOnly,
    autoComplete: "off",
    autoCapitalize: plain ? "none" : "sentences",
    autoCorrect: plain ? "off" : "on",
    spellCheck: !plain,
  } as const;
  // No box at rest; keyboard focus shows as a faint tinted pad around the text.
  const className =
    "min-w-0 rounded-[3px] bg-transparent p-0 text-foreground outline-none placeholder:text-muted-foreground/60 focus-visible:bg-foreground/[0.05] focus-visible:ring-4 focus-visible:ring-foreground/[0.05]";
  if (field.multiline && !props.secure) {
    return (
      <AutoGrowTextarea
        {...textInputProps}
        className={cn(className, "block w-full resize-none leading-relaxed")}
        onChange={props.onChange}
      />
    );
  }
  return (
    <input
      {...textInputProps}
      type={props.secure ? "password" : "text"}
      inputMode={address ? "email" : undefined}
      className={cn(className, "flex-1")}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}

function AutoGrowTextarea({
  onChange,
  className,
  ...props
}: Omit<ComponentProps<"textarea">, "onChange"> & {
  readonly onChange: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Browsers without `field-sizing: content` grow the field from its scroll height.
  useLayoutEffect(() => {
    const element = ref.current;
    if (supportsFieldSizing || !element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [props.value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={cn("field-sizing-content overflow-hidden", className)}
      onChange={(event) => onChange(event.target.value)}
      {...props}
    />
  );
}

/** Puts the cursor at the end of a card field, for the Edit action. */
export function focusCardField(id: string) {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return;
  element.focus();
  const end = element.value.length;
  element.setSelectionRange(end, end);
}

export type CardActionRole = "primary" | "secondary" | "destructive";

export interface CardActionItem {
  readonly key: string;
  readonly label: string;
  readonly role: CardActionRole;
  readonly pending: boolean;
  readonly disabled: boolean;
  /** Opens a page instead of answering, so it carries an outward arrow. */
  readonly link?: boolean;
  readonly type?: "button" | "submit";
  readonly onPress?: () => void;
}

/**
 * The actions under the sheet: the leading action as a solid pill, the others as
 * plain words, and an optional trailing Edit. Pass actions leading first.
 */
export function CardActionBar(props: {
  readonly actions: ReadonlyArray<CardActionItem>;
  readonly edit?: { readonly label: string; readonly onPress: () => void } | undefined;
}) {
  if (props.actions.length === 0 && !props.edit) return null;
  const [leading, ...rest] = props.actions;
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-1 gap-y-1.5 px-0.5">
      {leading ? <CardActionButton action={leading} pill /> : null}
      {rest.map((action) => (
        <CardActionButton key={action.key} action={action} />
      ))}
      {props.edit ? (
        <button
          type="button"
          onClick={props.edit.onPress}
          className="ml-auto flex h-9 items-center gap-1 rounded-md px-1 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PencilIcon aria-hidden className="size-3" />
          {props.edit.label}
        </button>
      ) : null}
    </div>
  );
}

function CardActionButton({
  action,
  pill = false,
}: {
  readonly action: CardActionItem;
  readonly pill?: boolean;
}) {
  const inactive = action.disabled && !action.pending;
  return (
    <button
      type={action.type ?? "button"}
      aria-label={action.pending ? action.label : undefined}
      aria-busy={action.pending}
      disabled={action.disabled}
      onClick={action.onPress}
      className={cn(
        "flex h-9 min-w-0 items-center justify-center gap-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pill
          ? "min-w-[72px] bg-foreground px-4 font-semibold text-background focus-visible:ring-offset-2 focus-visible:ring-offset-background active:opacity-80"
          : "px-3 font-medium text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground",
        action.role === "destructive" && "text-destructive-foreground",
        inactive && "opacity-40",
      )}
    >
      {action.pending ? (
        <Spinner className={cn("size-4", pill ? "text-background" : "text-muted-foreground")} />
      ) : (
        <>
          <span className="truncate">{action.label}</span>
          {action.link ? <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0" /> : null}
        </>
      )}
    </button>
  );
}

/** One option of a choice card: a ring that thickens in the text color when picked. */
export function CardChoiceRow(props: {
  readonly label: string;
  readonly destructive: boolean;
  readonly answered: boolean;
  readonly selected: boolean;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const faded = props.answered ? !props.selected : props.disabled && !props.pending;
  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center">
        {props.pending ? (
          <Spinner className="size-4 text-muted-foreground" />
        ) : (
          <span
            aria-hidden
            className={cn(
              "size-[18px] rounded-full",
              props.selected
                ? "border-[5px] border-foreground"
                : "border-[1.5px] border-foreground/30",
            )}
          />
        )}
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 break-words",
          props.selected && "font-medium",
          props.destructive && "text-destructive-foreground",
          faded && "text-muted-foreground",
        )}
      >
        {props.label}
      </span>
    </>
  );
  const rowClassName =
    "-mx-2 flex min-h-10 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left";
  if (props.answered) {
    return (
      <div role="radio" aria-checked={props.selected} aria-disabled className={rowClassName}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-busy={props.pending}
      disabled={props.disabled}
      onClick={props.onPress}
      className={cn(
        rowClassName,
        "outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring active:bg-foreground/[0.08] disabled:hover:bg-transparent",
      )}
    >
      {content}
    </button>
  );
}

export type CardStatusTone = "muted" | "danger";

/** The answered state under the sheet: a glyph, what happened, and when. */
export function CardStatus(props: {
  readonly icon: LucideIcon;
  readonly tone: CardStatusTone;
  readonly label?: string | undefined;
  readonly respondedAt: string;
  readonly time: string;
}) {
  const Icon = props.icon;
  return (
    <footer
      className={cn(
        "mt-2 flex items-center gap-1.5 px-1.5 text-[13px] text-muted-foreground",
        props.tone === "danger" && "text-destructive-foreground",
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />
      {props.label ? <span className="min-w-0 font-medium break-words">{props.label}</span> : null}
      {props.label ? (
        <span aria-hidden className="text-muted-foreground">
          ·
        </span>
      ) : null}
      <time className="shrink-0 text-muted-foreground tabular-nums" dateTime={props.respondedAt}>
        {props.time}
      </time>
    </footer>
  );
}
