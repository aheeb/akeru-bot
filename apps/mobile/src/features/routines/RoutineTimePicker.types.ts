export interface RoutineTimePickerProps {
  /** 24-hour `HH:MM`. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly accessibilityLabel: string;
}
