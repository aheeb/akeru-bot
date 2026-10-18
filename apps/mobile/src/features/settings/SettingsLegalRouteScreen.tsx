import { useMobileI18n } from "../../lib/i18n";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { SettingsLegalDocumentRouteScreen } from "./components/SettingsLegalDocumentRouteScreen";
import { LEGAL_URL } from "./lib/legal-document-url";

export function SettingsLegalRouteScreen() {
  const { t } = useMobileI18n();
  return (
    <>
      <NativeStackScreenOptions options={{ title: t("Legal") }} />
      <SettingsLegalDocumentRouteScreen documentUrl={LEGAL_URL} />
    </>
  );
}
