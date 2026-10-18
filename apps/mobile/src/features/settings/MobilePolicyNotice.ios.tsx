/**
 * The first-run policy notice as a native iOS alert. Opening a policy closes
 * the alert, so it comes back until the user confirms they reviewed both.
 *
 * @module features/settings/MobilePolicyNotice
 */
import { AKERU_PRIVACY_POLICY_VERSION, AKERU_TERMS_VERSION } from "@akeru/contracts/settings";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from "./lib/legal-document-url";
import {
  needsMobilePolicyAcknowledgement,
  shouldShowMobilePolicyNotice,
} from "./MobilePolicyNotice.logic";

export function MobilePolicyNotice() {
  const { t } = useMobileI18n();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const updatePreferences = useAtomSet(updateMobilePreferencesAtom);
  const loaded = AsyncResult.isSuccess(preferences);
  const appVariant =
    (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "development";
  const visible = shouldShowMobilePolicyNotice({
    appVariant,
    loaded,
    needsAcknowledgement: loaded && needsMobilePolicyAcknowledgement(preferences.value),
  });
  // Bumped after a policy opens, so the alert returns until the user confirms.
  const [presentation, setPresentation] = useState(0);
  const presented = useRef(false);

  useEffect(() => {
    if (!visible || presented.current) return;
    presented.current = true;
    const openPolicy = (url: string) => {
      presented.current = false;
      void Linking.openURL(url).catch(() => undefined);
      setPresentation((count) => count + 1);
    };
    Alert.alert(
      t("Review Akeru Bot policies"),
      t(
        "Akeru Bot runs locally. Provider prompts and enabled online features still send data to their listed services.",
      ),
      [
        { text: t("Terms of Use"), onPress: () => openPolicy(TERMS_OF_SERVICE_URL) },
        { text: t("Privacy Policy"), onPress: () => openPolicy(PRIVACY_POLICY_URL) },
        {
          text: t("I reviewed these drafts"),
          style: "default",
          isPreferred: true,
          onPress: () => {
            presented.current = false;
            updatePreferences({
              reviewedPrivacyPolicyVersion: AKERU_PRIVACY_POLICY_VERSION,
              reviewedTermsVersion: AKERU_TERMS_VERSION,
            });
          },
        },
      ],
      { cancelable: false },
    );
  }, [visible, presentation, t, updatePreferences]);

  return null;
}
