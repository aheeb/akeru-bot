/**
 * A provider's access as SwiftUI form rows: the status with its symbol, any
 * failure or credential warning, and the folded details about which
 * subscription unlocks it and what this environment has saved.
 *
 * @module features/settings/ProviderAccessSummary
 */
import {
  providerAccessGuide,
  type ProviderAccessStatusInput,
} from "@akeru/client-runtime/provider-access";
import type { SubscriptionProviderId } from "@akeru/contracts";
import { DisclosureGroup } from "@expo/ui/swift-ui";
import { useState } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { DetailText, FormNote, StatusRow } from "./statusForm.ios";
import { providerAccessTone } from "./statusTone";

export function ProviderAccessSummary({
  provider,
  status,
  models,
  connectionLabel,
  accountLabel,
}: {
  readonly provider: SubscriptionProviderId;
  readonly status: ProviderAccessStatusInput | undefined;
  readonly models?: ReadonlyArray<string> | undefined;
  /** How the environment is signed in, such as "API key saved", shown on the right. */
  readonly connectionLabel?: string | undefined;
  /** The signed-in account, when the provider reports one. */
  readonly accountLabel?: string | undefined;
}) {
  const { t } = useMobileI18n();
  const [expanded, setExpanded] = useState(false);
  const guide = providerAccessGuide(provider, status, { models, t });
  if (!guide) return null;

  const details: ReadonlyArray<readonly [string, string]> = [
    [
      t("Unlocks with"),
      guide.alternative ? `${guide.unlockedBy} ${guide.alternative}` : guide.unlockedBy,
    ],
    [t("Models"), guide.models],
    [t("API access"), guide.apiAccess],
    [t("Published limits"), guide.limits],
    [t("This computer"), guide.saved],
  ];

  return (
    <>
      <StatusRow
        tone={providerAccessTone(guide.state)}
        busy={guide.state === "checking"}
        title={guide.stateLabel}
        subtitle={accountLabel ?? null}
        value={connectionLabel ?? null}
      />
      {guide.failure ? <FormNote tone="error" text={guide.failure} /> : null}
      {guide.warning ? <FormNote tone="warning" text={guide.warning} /> : null}
      <DisclosureGroup
        label={t("Access details")}
        isExpanded={expanded}
        onIsExpandedChange={setExpanded}
      >
        {details.map(([label, value]) => (
          <DetailText key={label} label={label} value={value} />
        ))}
      </DisclosureGroup>
    </>
  );
}
