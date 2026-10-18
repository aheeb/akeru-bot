import type {
  CheckInsFormProps,
  RoutineDetailFormProps,
  RoutineEditFormProps,
  RoutineListFormProps,
  RoutineMessageViewProps,
} from "./RoutineForms.types";

/** Android and web keep the React Native routine screens; iOS swaps in SwiftUI forms. */
export const NATIVE_ROUTINE_FORMS = false;

export function RoutineListForm(_props: RoutineListFormProps): null {
  return null;
}

export function CheckInsForm(_props: CheckInsFormProps): null {
  return null;
}

export function RoutineDetailForm(_props: RoutineDetailFormProps): null {
  return null;
}

export function RoutineEditForm(_props: RoutineEditFormProps): null {
  return null;
}

export function RoutineMessageView(_props: RoutineMessageViewProps): null {
  return null;
}
