/**
 * SwiftUI forms for the routine screens: the same grouped lists, switches,
 * segmented pickers, and date pickers as iOS Settings and Clock.
 *
 * @module features/routines/RoutineForms
 */
import {
  Button,
  ContentUnavailableView,
  DatePicker,
  Form,
  Host,
  HStack,
  Image,
  LabeledContent,
  Picker,
  ProgressView,
  Section,
  Spacer,
  SwipeActions,
  Text,
  TextField,
  Toggle,
  useNativeState,
  VStack,
} from "@expo/ui/swift-ui";
import { IOS_SWITCH_GREEN } from "../../native/iosColors";
import {
  autocorrectionDisabled,
  datePickerStyle,
  fixedSize,
  font,
  foregroundStyle,
  keyboardType,
  lineLimit,
  listRowBackground,
  multilineTextAlignment,
  pickerStyle,
  scrollDismissesKeyboard,
  tag,
  textInputAutocapitalization,
  textSelection,
  disabled as disabledModifier,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useHeaderHeight } from "@react-navigation/elements";
import { useEffect, useRef } from "react";
import { PlatformColor } from "react-native";

import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";

import {
  dateForRoutineDate,
  dateForRoutineTime,
  routineDateFromDate,
  routineTimeFromDate,
} from "./routineTime";
import type {
  CheckInsFormProps,
  CheckInsSectionModel,
  RoutineDetailFormProps,
  RoutineEditFormProps,
  RoutineEmailFields,
  RoutineListFormProps,
  RoutineMessageViewProps,
  RoutineTriggerSection,
} from "./RoutineForms.types";

export const NATIVE_ROUTINE_FORMS = true;

/** Plain text-button actions read as system blue, like iOS Settings. */
const SYSTEM_BLUE = PlatformColor("systemBlue");
// Both modifiers: tint alone colors the title while the icon keeps the form tint.
const ACTION = [tint(SYSTEM_BLUE), foregroundStyle(SYSTEM_BLUE)];

const TONE_COLOR = {
  success: "green",
  error: "red",
  warning: "orange",
  info: "blue",
  secondary: "secondary",
} as const;

/** Hosts a SwiftUI form; with liquid glass the bar is transparent, so content starts below it. */
function FormHost(props: { readonly children: React.ReactNode }) {
  const headerHeight = useHeaderHeight();
  const accent = String(useThemeColor("--color-primary"));
  return (
    <Host style={{ flex: 1, paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0 }}>
      <Form modifiers={[scrollDismissesKeyboard("interactively"), tint(accent)]}>
        {props.children}
      </Form>
    </Host>
  );
}

/** A whole-screen spinner or message, centered below the navigation bar. */
export function RoutineMessageView(props: RoutineMessageViewProps) {
  const headerHeight = useHeaderHeight();
  return (
    <Host style={{ flex: 1, paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0 }}>
      {props.loading ? (
        <VStack spacing={12}>
          <ProgressView />
          <Text modifiers={[foregroundStyle("secondary")]}>{props.title}</Text>
        </VStack>
      ) : (
        <ContentUnavailableView
          title={props.title}
          systemImage={props.systemImage}
          description={props.description}
          modifiers={[fixedSize({ vertical: true })]}
        />
      )}
    </Host>
  );
}

/**
 * Follow-ups with swipe to cancel, as in Mail and Reminders, under a status
 * line for the next check-in. A full swipe cancels, so VoiceOver gets the
 * same action from the row's actions rotor.
 */
function CheckInsSection(props: { readonly checkIns: CheckInsSectionModel }) {
  const { checkIns } = props;
  return (
    <Section
      title={checkIns.title}
      footer={checkIns.footer ? <Text>{checkIns.footer}</Text> : undefined}
    >
      <HStack spacing={10}>
        <Image systemName="bell.badge" size={17} color="secondary" />
        <Text modifiers={[foregroundStyle("secondary")]}>{checkIns.status}</Text>
      </HStack>
      {checkIns.followUps.length === 0 && checkIns.emptyFollowUps ? (
        <Text modifiers={[foregroundStyle("secondary")]}>{checkIns.emptyFollowUps}</Text>
      ) : null}
      {checkIns.followUps.map((row) => (
        <SwipeActions key={row.id}>
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[foregroundStyle("primary"), lineLimit(1)]}>{row.title}</Text>
            <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
              {row.detail}
            </Text>
            <Text
              modifiers={[
                font({ textStyle: "footnote" }),
                foregroundStyle("secondary"),
                lineLimit(2),
              ]}
            >
              {row.note}
            </Text>
          </VStack>
          <SwipeActions.Actions edge="trailing">
            <Button
              role="destructive"
              label={checkIns.cancelLabel}
              systemImage="xmark"
              onPress={row.onCancel}
              modifiers={[disabledModifier(row.canceling)]}
            />
          </SwipeActions.Actions>
        </SwipeActions>
      ))}
      {checkIns.showAll ? (
        <Button onPress={checkIns.showAll.onPress}>
          <HStack spacing={12}>
            <Text modifiers={[foregroundStyle("primary")]}>{checkIns.showAll.label}</Text>
            <Spacer />
            <Image systemName="chevron.right" size={13} color="secondary" />
          </HStack>
        </Button>
      ) : null}
    </Section>
  );
}

/** The full Check-ins screen: status, follow-ups to cancel, and recent runs. */
export function CheckInsForm(props: CheckInsFormProps) {
  return (
    <FormHost>
      <CheckInsSection checkIns={props.checkIns} />
      <Section title={props.recentTitle}>
        {props.recent.length === 0 ? (
          <Text modifiers={[foregroundStyle("secondary")]}>{props.emptyRecent}</Text>
        ) : (
          props.recent.map((run) => (
            <VStack key={run.id} alignment="leading" spacing={4}>
              <HStack spacing={6}>
                <Image systemName="circle.fill" size={8} color={TONE_COLOR[run.tone]} />
                <Text
                  modifiers={[font({ weight: "medium" }), foregroundStyle(TONE_COLOR[run.tone])]}
                >
                  {run.outcome}
                </Text>
                <Spacer />
                <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                  {run.time}
                </Text>
              </HStack>
              <Text
                modifiers={[
                  font({ textStyle: "subheadline" }),
                  foregroundStyle("secondary"),
                  lineLimit(3),
                ]}
              >
                {run.summary}
              </Text>
              {run.onOpenChat ? (
                <Button
                  label={props.checkIns.openChatLabel}
                  onPress={run.onOpenChat}
                  modifiers={ACTION}
                />
              ) : null}
            </VStack>
          ))
        )}
      </Section>
    </FormHost>
  );
}

export function RoutineListForm(props: RoutineListFormProps) {
  // The app's own accent (near-black, or white in dark mode) marks the add action.
  const accent = String(useThemeColor("--color-primary"));
  return (
    <FormHost>
      {props.newRoutine ? (
        <Section>
          <Button onPress={props.newRoutine.onPress}>
            <HStack spacing={12}>
              <Image systemName="plus.circle.fill" size={28} color={accent} />
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[font({ weight: "semibold" })]}>{props.newRoutine.title}</Text>
                <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                  {props.newRoutine.subtitle}
                </Text>
              </VStack>
            </HStack>
          </Button>
        </Section>
      ) : null}
      {props.checkIns ? <CheckInsSection checkIns={props.checkIns} /> : null}
      {props.empty ? (
        // An empty list, like Reminders: a quiet message, not a row that looks tappable.
        <Section>
          <ContentUnavailableView
            title={props.empty.title}
            systemImage="clock.arrow.circlepath"
            description={props.empty.body}
            modifiers={[fixedSize({ vertical: true }), listRowBackground("clear")]}
          />
        </Section>
      ) : (
        <Section title={props.sectionTitle}>
          {props.rows.map((row) => (
            <HStack key={row.id} spacing={12}>
              <Button onPress={row.onOpen}>
                <VStack alignment="leading" spacing={2}>
                  <Text modifiers={[foregroundStyle("primary"), lineLimit(1)]}>{row.name}</Text>
                  <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                    {row.schedule}
                  </Text>
                  <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                    {row.note}
                  </Text>
                </VStack>
              </Button>
              <Spacer />
              {row.active === null ? (
                <Image systemName="chevron.right" size={13} color="secondary" />
              ) : (
                <Toggle
                  isOn={row.active}
                  onIsOnChange={row.onToggle}
                  modifiers={[tint(IOS_SWITCH_GREEN), disabledModifier(row.toggleDisabled)]}
                />
              )}
            </HStack>
          ))}
        </Section>
      )}
    </FormHost>
  );
}

export function RoutineDetailForm(props: RoutineDetailFormProps) {
  return (
    <FormHost>
      {props.active ? (
        <Section footer={props.active.footer ? <Text>{props.active.footer}</Text> : undefined}>
          <Toggle
            label={props.active.label}
            isOn={props.active.value}
            onIsOnChange={props.active.onChange}
            modifiers={[tint(IOS_SWITCH_GREEN), disabledModifier(props.active.disabled)]}
          />
        </Section>
      ) : null}
      {props.review ? (
        <Section footer={<Text>{props.review.body}</Text>}>
          <Label systemImage="exclamationmark.circle.fill" color="orange">
            {props.review.title}
          </Label>
          <Button
            label={props.review.approveLabel}
            onPress={props.review.onApprove}
            modifiers={[...ACTION, disabledModifier(props.review.disabled)]}
          />
        </Section>
      ) : null}
      <Section title={props.whenTitle}>
        {props.whenRows.map((row) => (
          <LabeledContent key={row.label} label={row.label}>
            <Text modifiers={[foregroundStyle("secondary")]}>{row.value}</Text>
          </LabeledContent>
        ))}
      </Section>
      {props.trigger ? <TriggerSection trigger={props.trigger} /> : null}
      <Section title={props.instructionTitle}>
        <Text>{props.instruction}</Text>
      </Section>
      <Section title={props.runsTitle}>
        {props.runs.length === 0 ? (
          <Text modifiers={[foregroundStyle("secondary")]}>{props.emptyRuns}</Text>
        ) : (
          props.runs.map((run) => (
            <VStack key={run.id} alignment="leading" spacing={4}>
              <HStack spacing={6}>
                <Image systemName="circle.fill" size={8} color={TONE_COLOR[run.tone]} />
                <Text
                  modifiers={[font({ weight: "medium" }), foregroundStyle(TONE_COLOR[run.tone])]}
                >
                  {run.status}
                </Text>
                <Spacer />
                <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                  {run.time}
                </Text>
              </HStack>
              {run.trigger ? (
                <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
                  {run.trigger}
                </Text>
              ) : null}
              <Text
                modifiers={[
                  font({ textStyle: "subheadline" }),
                  foregroundStyle("secondary"),
                  lineLimit(3),
                ]}
              >
                {run.summary}
              </Text>
            </VStack>
          ))
        )}
      </Section>
      <Section>
        {props.actions.map((action) => (
          <Button
            key={action.label}
            label={action.label}
            systemImage={action.systemImage}
            onPress={action.onPress}
            modifiers={[...ACTION, disabledModifier(action.disabled ?? false)]}
          />
        ))}
      </Section>
      <Section footer={<Text>{props.deleteAction.footer}</Text>}>
        <Button
          role="destructive"
          label={props.deleteAction.label}
          systemImage={props.deleteAction.systemImage}
          onPress={props.deleteAction.onPress}
          modifiers={[disabledModifier(props.deleteAction.disabled ?? false)]}
        />
      </Section>
    </FormHost>
  );
}

function TriggerSection(props: { readonly trigger: RoutineTriggerSection }) {
  const { trigger } = props;
  return (
    <Section
      title={trigger.title}
      footer={trigger.footer ? <Text>{trigger.footer}</Text> : undefined}
    >
      {trigger.rows.map((row) => (
        <LabeledContent key={row.label} label={row.label}>
          <Text modifiers={[foregroundStyle("secondary")]}>{row.value}</Text>
        </LabeledContent>
      ))}
      {trigger.link ? (
        <Text
          modifiers={[
            font({ textStyle: "footnote", design: "monospaced" }),
            foregroundStyle(trigger.link.value ? "primary" : "secondary"),
            textSelection(true),
          ]}
        >
          {trigger.link.value ?? trigger.link.placeholder}
        </Text>
      ) : null}
      {trigger.link ? (
        <Button
          label={trigger.link.copyLabel}
          systemImage="doc.on.doc"
          onPress={trigger.link.onCopy}
          modifiers={[...ACTION, disabledModifier(trigger.link.value === null)]}
        />
      ) : null}
    </Section>
  );
}

function Label(props: {
  readonly systemImage: "exclamationmark.circle.fill";
  readonly color: string;
  readonly children: string;
}) {
  return (
    <HStack spacing={8}>
      <Image systemName={props.systemImage} size={17} color={props.color} />
      <Text modifiers={[font({ weight: "semibold" })]}>{props.children}</Text>
    </HStack>
  );
}

export function RoutineEditForm(props: RoutineEditFormProps) {
  const accent = String(useThemeColor("--color-primary"));
  const name = useNativeState(props.job);
  const instruction = useNativeState(props.procedure);
  return (
    <FormHost>
      <Section title={props.labels.name}>
        <TextField
          text={name}
          placeholder={props.labels.namePlaceholder}
          onTextChange={props.onChangeJob}
        />
      </Section>
      <Section
        title={props.labels.instruction}
        footer={<Text>{props.labels.instructionFooter}</Text>}
      >
        <TextField
          text={instruction}
          axis="vertical"
          onTextChange={props.onChangeProcedure}
          modifiers={[lineLimit(12, { reservesSpace: false })]}
        />
      </Section>
      <Section
        title={props.labels.whenToRun}
        footer={
          props.kind === "once" && props.onceInPast ? (
            <Text>{props.labels.pastDate}</Text>
          ) : undefined
        }
      >
        {/* A menu, not segments: seven kinds, two of them long sentences, do not fit a row. */}
        <Picker
          label={props.labels.runs}
          selection={props.kind}
          onSelectionChange={(value) => props.onChangeKind(value as RoutineEditFormProps["kind"])}
          modifiers={[pickerStyle("menu")]}
        >
          {props.kindOptions.map((option) => (
            <Text key={option.value} modifiers={[tag(option.value)]}>
              {option.label}
            </Text>
          ))}
        </Picker>
        {props.kind === "interval" ? (
          <Picker
            label={props.labels.every}
            selection={props.everyMinutes ?? 60}
            onSelectionChange={(value) => props.onChangeEvery(Number(value))}
            modifiers={[pickerStyle("menu")]}
          >
            {props.intervalOptions.map((option) => (
              <Text key={option.value} modifiers={[tag(option.value)]}>
                {option.label}
              </Text>
            ))}
          </Picker>
        ) : null}
        {props.kind === "once" ? (
          // Like Reminders: a compact calendar date that starts no earlier than today.
          <DatePicker
            title={props.labels.date}
            displayedComponents={["date"]}
            selection={dateForRoutineDate(props.date)}
            range={{ start: dateForRoutineDate(null) }}
            onDateChange={(date) => props.onChangeDate(routineDateFromDate(date))}
            modifiers={[datePickerStyle("compact")]}
          />
        ) : null}
        {props.time !== null ? (
          <DatePicker
            title={props.kind === "interval" ? props.labels.startingAt : props.labels.time}
            displayedComponents={["hourAndMinute"]}
            selection={dateForRoutineTime(props.time)}
            onDateChange={(date) => props.onChangeTime(routineTimeFromDate(date))}
            modifiers={[datePickerStyle("compact")]}
          />
        ) : null}
        {props.kind === "interval" ? (
          <Toggle
            label={props.labels.onlyBetween}
            isOn={props.until !== null}
            onIsOnChange={(on) => props.onChangeUntil(on ? "22:00" : null)}
            modifiers={[tint(IOS_SWITCH_GREEN)]}
          />
        ) : null}
        {props.kind === "interval" && props.until !== null ? (
          <DatePicker
            title={props.labels.until}
            displayedComponents={["hourAndMinute"]}
            selection={dateForRoutineTime(props.until)}
            onDateChange={(date) => props.onChangeUntil(routineTimeFromDate(date))}
            modifiers={[datePickerStyle("compact")]}
          />
        ) : null}
        {props.time !== null ? (
          <LabeledContent label={props.labels.timezone}>
            <Text modifiers={[foregroundStyle("secondary")]}>{props.timezone}</Text>
          </LabeledContent>
        ) : null}
      </Section>
      {props.email ? <EmailSection email={props.email} /> : null}
      {props.kind === "weekly" ? (
        // The Clock app's Repeat list: every day of the week with a checkmark.
        <Section title={props.labels.days}>
          {props.weekdays.map((day) => (
            <Button key={day.value} onPress={() => props.onToggleDay(day.value)}>
              <HStack>
                <Text modifiers={[foregroundStyle("primary")]}>{day.label}</Text>
                <Spacer />
                {day.selected ? <Image systemName="checkmark" size={15} color={accent} /> : null}
              </HStack>
            </Button>
          ))}
        </Section>
      ) : null}
    </FormHost>
  );
}

/** The watched mailbox and the rules an incoming message must match. */
function EmailSection(props: { readonly email: RoutineEmailFields }) {
  const { email } = props;
  return (
    <Section title={email.title} footer={<Text>{email.footer}</Text>}>
      {email.emptyNote !== null ? (
        <Text modifiers={[foregroundStyle("secondary")]}>{email.emptyNote}</Text>
      ) : (
        <Picker
          label={email.mailboxLabel}
          selection={email.mailboxId}
          onSelectionChange={(value) => email.onChangeMailbox(String(value))}
          modifiers={[pickerStyle("menu")]}
        >
          {email.mailboxes.map((mailbox) => (
            <Text key={mailbox.value} modifiers={[tag(mailbox.value)]}>
              {mailbox.label}
            </Text>
          ))}
        </Picker>
      )}
      {email.rules.map((rule) => (
        <EmailRuleField key={rule.key} rule={rule} />
      ))}
      {email.suggestion ? (
        <Button
          label={email.suggestion.label}
          systemImage="plus.circle"
          onPress={email.suggestion.onPress}
          modifiers={ACTION}
        />
      ) : null}
    </Section>
  );
}

function EmailRuleField(props: { readonly rule: RoutineEmailFields["rules"][number] }) {
  const { rule } = props;
  const text = useNativeState(rule.value);
  // The field owns its text while the user types; a value set from outside, such
  // as the plus-address suggestion, is pushed into it once.
  const typed = useRef(rule.value);
  useEffect(() => {
    if (rule.value === typed.current) return;
    typed.current = rule.value;
    text.set(rule.value);
  }, [rule.value, text]);
  const address = rule.key !== "subjectContains";
  return (
    <LabeledContent label={rule.label}>
      <TextField
        text={text}
        placeholder={rule.placeholder}
        onTextChange={(value) => {
          typed.current = value;
          rule.onChange(value);
        }}
        modifiers={[
          multilineTextAlignment("trailing"),
          ...(address
            ? [
                keyboardType("email-address"),
                textInputAutocapitalization("never"),
                autocorrectionDisabled(),
              ]
            : []),
        ]}
      />
    </LabeledContent>
  );
}
