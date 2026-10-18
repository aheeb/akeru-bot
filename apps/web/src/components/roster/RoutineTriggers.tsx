import { useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import {
  routineDefaultOnceDate,
  type RoutineAdapterFrequency,
  type RoutineAdapterSchedule,
} from "@akeru/client-runtime/routines";
import {
  routinePlusAddress,
  type RoutineEmailMatch,
  type RoutineMailbox,
  type RoutineWebhookResult,
} from "@akeru/contracts";

import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useI18n } from "../../i18n";
import { isLoopbackHostname } from "../../environments/primary/target";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

/**
 * The schedule after the form's kind select changes. Fields other kinds use stay
 * in the draft, so switching to a trigger and back restores the clock settings,
 * and switching away from email and back keeps its mailbox and rules.
 */
export function routineScheduleWithFrequency(
  schedule: RoutineAdapterSchedule,
  frequency: RoutineAdapterFrequency,
  mailboxes: readonly RoutineMailbox[] | null,
): RoutineAdapterSchedule {
  return {
    ...schedule,
    frequency,
    weekday: frequency === "weekly" ? (schedule.weekday ?? 1) : null,
    everyMinutes: frequency === "interval" ? (schedule.everyMinutes ?? 60) : null,
    date: frequency === "once" ? (schedule.date ?? routineDefaultOnceDate(schedule.time)) : null,
    ...(frequency === "email"
      ? {
          mailboxId: schedule.mailboxId ?? mailboxes?.[0]?.id ?? null,
          match: schedule.match ?? {},
        }
      : {}),
  };
}

/**
 * True while an email routine has no mailbox it can save with: none picked, or,
 * once the list has loaded, one that was removed since.
 */
export function routineEmailMailboxMissing(
  schedule: Pick<RoutineAdapterSchedule, "frequency" | "mailboxId">,
  mailboxes: readonly RoutineMailbox[] | null,
): boolean {
  if (schedule.frequency !== "email") return false;
  if (!schedule.mailboxId) return true;
  return mailboxes !== null && !mailboxes.some((mailbox) => mailbox.id === schedule.mailboxId);
}

/** "Work (you@gmail.com)", or the bare address when the label repeats it. */
export function routineMailboxLabel(mailbox: Pick<RoutineMailbox, "label" | "address">): string {
  return mailbox.label === mailbox.address
    ? mailbox.address
    : `${mailbox.label} (${mailbox.address})`;
}

/**
 * The URL a webhook routine listens on: the server's public origin when it has
 * one, else the origin this client reaches the environment on.
 */
export function routineWebhookUrl(
  webhook: RoutineWebhookResult,
  environmentUrl: (path: string) => string,
): string {
  return webhook.publicOrigin
    ? `${webhook.publicOrigin.replace(/\/+$/, "")}${webhook.path}`
    : environmentUrl(webhook.path);
}

/** Who can call a webhook URL: anyone, other devices on the network, or this computer only. */
export function routineWebhookReach(
  webhook: RoutineWebhookResult,
  url: string,
): "public" | "network" | "local" {
  if (webhook.publicOrigin) return "public";
  try {
    return isLoopbackHostname(new URL(url).hostname) ? "local" : "network";
  } catch {
    return "network";
  }
}

function withRule(
  match: RoutineEmailMatch,
  key: keyof RoutineEmailMatch,
  value: string,
): RoutineEmailMatch {
  const { [key]: _previous, ...rest } = match;
  return value === "" ? rest : { ...rest, [key]: value };
}

/** Mailbox and match rules of an email routine in the routine form. */
export function RoutineEmailFields({
  schedule,
  mailboxes,
  onChange,
  onOpenEmailSettings,
}: {
  readonly schedule: RoutineAdapterSchedule;
  /** Null until the mailbox list has loaded. */
  readonly mailboxes: readonly RoutineMailbox[] | null;
  readonly onChange: (schedule: RoutineAdapterSchedule) => void;
  readonly onOpenEmailSettings?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const match = schedule.match ?? {};
  const selected = mailboxes?.find((mailbox) => mailbox.id === schedule.mailboxId) ?? null;
  const dedicatedAddress = selected ? routinePlusAddress(selected.address) : null;
  const setRule = (key: keyof RoutineEmailMatch, value: string) =>
    onChange({ ...schedule, match: withRule(match, key, value) });

  return (
    <div className="space-y-4">
      {mailboxes !== null && mailboxes.length === 0 && !schedule.mailboxId ? (
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
          <p className="text-xs text-muted-foreground">
            {t("Connect a mailbox in Settings to start routines from email.")}
          </p>
          {onOpenEmailSettings ? (
            <Button className="mt-2" size="xs" variant="outline" onClick={onOpenEmailSettings}>
              {t("Open email settings")}
            </Button>
          ) : null}
        </div>
      ) : (
        <label className="block space-y-1.5 text-sm">
          <span>{t("Mailbox")}</span>
          <Select
            value={schedule.mailboxId ?? ""}
            onValueChange={(mailboxId) => {
              if (!mailboxId) return;
              onChange({ ...schedule, mailboxId });
            }}
          >
            <SelectTrigger aria-label={t("Mailbox")} className="w-full">
              <SelectValue>
                {selected
                  ? routineMailboxLabel(selected)
                  : schedule.mailboxId && mailboxes !== null
                    ? t("Mailbox removed")
                    : t("Choose a mailbox")}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {(mailboxes ?? []).map((mailbox) => (
                <SelectItem key={mailbox.id} value={mailbox.id}>
                  {routineMailboxLabel(mailbox)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {schedule.mailboxId && mailboxes !== null && !selected ? (
            <span className="block text-xs text-destructive">
              {t("This mailbox was removed. Choose another one.")}
            </span>
          ) : null}
        </label>
      )}
      <fieldset className="space-y-3 text-sm">
        <legend className="mb-1.5 text-xs text-muted-foreground">
          {t(
            "Every rule you fill in must match. Leave them all empty to run on every new message.",
          )}
        </legend>
        <label className="block space-y-1.5">
          <span>{t("To")}</span>
          <Input
            value={match.to ?? ""}
            placeholder={dedicatedAddress ?? ""}
            onChange={(event) => setRule("to", event.target.value)}
          />
          {dedicatedAddress && !match.to ? (
            <Button
              size="xs"
              variant="ghost"
              className="-mx-1.5 text-muted-foreground"
              onClick={() => setRule("to", dedicatedAddress)}
            >
              {t("Use {address}", { address: dedicatedAddress })}
            </Button>
          ) : null}
        </label>
        <label className="block space-y-1.5">
          <span>{t("From")}</span>
          <Input
            value={match.from ?? ""}
            onChange={(event) => setRule("from", event.target.value)}
          />
        </label>
        <label className="block space-y-1.5">
          <span>{t("Subject contains")}</span>
          <Input
            value={match.subjectContains ?? ""}
            onChange={(event) => setRule("subjectContains", event.target.value)}
          />
        </label>
      </fieldset>
    </div>
  );
}

/** The mailbox and rules an email routine reads, in the routine detail. */
export function RoutineEmailTriggerDetail({
  schedule,
  mailboxes,
}: {
  readonly schedule: RoutineAdapterSchedule;
  /** Null until the mailbox list has loaded. */
  readonly mailboxes: readonly RoutineMailbox[] | null;
}) {
  const { t } = useI18n();
  const mailbox = mailboxes?.find((candidate) => candidate.id === schedule.mailboxId) ?? null;
  const match = schedule.match ?? {};
  const rules: ReadonlyArray<readonly [string, string | undefined]> = [
    [t("To"), match.to],
    [t("From"), match.from],
    [t("Subject contains"), match.subjectContains],
  ];
  return (
    <>
      <div className="flex gap-2">
        <dt>{t("Mailbox")}</dt>
        <dd
          className={`min-w-0 truncate ${mailbox || mailboxes === null ? "text-foreground" : "text-destructive"}`}
        >
          {mailbox ? routineMailboxLabel(mailbox) : mailboxes === null ? "…" : t("Mailbox removed")}
        </dd>
      </div>
      {rules.map(([label, value]) =>
        value ? (
          <div key={label} className="flex gap-2">
            <dt>{label}</dt>
            <dd className="min-w-0 truncate text-foreground">{value}</dd>
          </div>
        ) : null,
      )}
    </>
  );
}

/** A webhook routine's URL with a Copy button and a note on who can reach it. */
export function RoutineWebhookUrlView({
  url,
  reach,
  error = null,
}: {
  /** Null while the URL is loading or failed to load. */
  readonly url: string | null;
  readonly reach: "public" | "network" | "local";
  readonly error?: string | null;
}) {
  const { t } = useI18n();
  // The result belongs to the URL it copied, so a different URL starts idle.
  const [copyResult, setCopyResult] = useState<{
    readonly url: string;
    readonly state: "copied" | "failed";
  } | null>(null);
  const copyState = url !== null && copyResult?.url === url ? copyResult.state : "idle";
  const copy = async (value: string) => {
    const copied = await writeTextToClipboard(value, "webhook URL").catch(() => false);
    setCopyResult({ url: value, state: copied ? "copied" : "failed" });
  };

  return (
    <section data-testid="routine-webhook">
      <h5 className="text-xs font-medium text-muted-foreground">{t("Webhook URL")}</h5>
      {url === null ? (
        <p className={`mt-1 text-xs ${error ? "text-destructive" : "text-muted-foreground"}`}>
          {error ? t("Could not load the webhook URL.") : t("Loading")}
        </p>
      ) : (
        <>
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-border bg-muted/30 py-1 pr-1 pl-2.5">
            <code className="min-w-0 flex-1 select-all break-all font-mono text-xs">{url}</code>
            <Button
              size="xs"
              variant="ghost"
              aria-label={t("Copy webhook URL")}
              onClick={() => void copy(url)}
            >
              {copyState === "copied" ? (
                <CheckIcon aria-hidden className="size-3.5" />
              ) : (
                <CopyIcon aria-hidden className="size-3.5" />
              )}
              {copyState === "copied" ? t("Copied") : t("Copy")}
            </Button>
          </div>
          {copyState === "failed" ? (
            <p role="alert" className="mt-1 text-xs text-muted-foreground">
              {t("Couldn't copy the URL. Select it and copy it manually.")}
            </p>
          ) : null}
          <p className="mt-1.5 text-xs text-muted-foreground">
            {reach === "local"
              ? t(
                  "Reachable only from this computer. Set up a public origin or tunnel to call it from elsewhere.",
                )
              : reach === "network"
                ? t(
                    "Reachable on your tailnet or local network. Set up a public origin or tunnel to call it from the internet.",
                  )
                : t("Reachable from the internet through this server's public origin.")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("Anyone with this URL can start the routine, so keep it private.")}
          </p>
        </>
      )}
    </section>
  );
}
