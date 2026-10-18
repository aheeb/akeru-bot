import { AppTextInput as TextInput } from "../../components/AppText";
import type { RoutineTimePickerProps } from "./RoutineTimePicker.types";
import { normalizeRoutineTime } from "./routineTime";

/** Android and web fallback: a 24-hour HH:MM field that settles on blur. */
export function RoutineTimePicker(props: RoutineTimePickerProps) {
  return (
    <TextInput
      accessibilityLabel={props.accessibilityLabel}
      defaultValue={props.value}
      keyboardType="numbers-and-punctuation"
      maxLength={5}
      className="min-h-0 w-[72px] rounded-xl px-2 py-1.5 text-center text-base tabular-nums"
      onEndEditing={(event) => {
        const next = normalizeRoutineTime(event.nativeEvent.text);
        if (next) props.onChange(next);
      }}
    />
  );
}
