import { DatePicker, Host } from "@expo/ui/swift-ui";

import type { RoutineTimePickerProps } from "./RoutineTimePicker.types";
import { dateForRoutineTime, routineTimeFromDate } from "./routineTime";

/** Native wheel-free compact time picker, the same control as Clock and Calendar. */
export function RoutineTimePicker(props: RoutineTimePickerProps) {
  return (
    <Host matchContents>
      <DatePicker
        displayedComponents={["hourAndMinute"]}
        selection={dateForRoutineTime(props.value)}
        onDateChange={(date) => props.onChange(routineTimeFromDate(date))}
      />
    </Host>
  );
}
