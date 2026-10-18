import { createContext, use } from "react";

/** How screens inside the chat settings sheet close the whole sheet. */
export type ThreadSettingsPickerPresentation = {
  readonly onClose: () => void;
};

export const ThreadSettingsPickerPresentationContext =
  createContext<ThreadSettingsPickerPresentation | null>(null);

export function useThreadSettingsPickerPresentation() {
  const value = use(ThreadSettingsPickerPresentationContext);
  if (!value) {
    throw new Error(
      "useThreadSettingsPickerPresentation must be used inside ThreadSettingsPickerNavigator.",
    );
  }
  return value;
}
