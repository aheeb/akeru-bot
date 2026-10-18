import { View } from "react-native";

import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import type { RoutineMailboxesFormProps } from "./RoutineMailboxesForm.types";

/** Android and web leave mailbox setup to desktop and web Settings; iOS has a SwiftUI form. */
export function RoutineMailboxesForm(_props: RoutineMailboxesFormProps) {
  const { t } = useMobileI18n();
  return (
    <View className="flex-1 items-center justify-center bg-sheet px-6">
      <Text className="text-center text-[15px] text-foreground-muted">
        {t("Connect mailboxes from desktop or web Settings.")}
      </Text>
    </View>
  );
}
