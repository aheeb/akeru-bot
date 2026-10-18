/**
 * Settings → Advanced → Connection check (remote health) as a collapsed SwiftUI
 * disclosure group: one row per doctor check with its status on the right.
 * Hidden on local installs and on sessions that cannot read access health.
 * Repairs stay in desktop and web Settings.
 *
 * @module features/settings/RemoteHealthSection
 */
import type { EnvironmentId, RemoteDiagnosticStatus } from "@akeru/contracts";
import {
  Button,
  DisclosureGroup,
  HStack,
  ProgressView,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import { disabled, font, foregroundStyle, lineLimit } from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";

import { useMobileI18n } from "../../lib/i18n";
import {
  REMOTE_HEALTH_CHECK_TITLES,
  REMOTE_HEALTH_STATUS_LABELS,
} from "./RemoteHealthSection.logic";
import { useRemoteHealth } from "./useRemoteHealth";

const STATUS_COLOR: Record<RemoteDiagnosticStatus, string> = {
  pass: "green",
  warning: "orange",
  fail: "red",
};

export function RemoteHealthSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const { view, isPending, refresh } = useRemoteHealth(environmentId);
  const [expanded, setExpanded] = useState(false);
  if (view.kind === "hidden") return null;

  return (
    <DisclosureGroup
      label={t("Connection check")}
      isExpanded={expanded}
      onIsExpandedChange={setExpanded}
    >
      {view.kind === "report"
        ? view.checks.map((check) => (
            <HStack key={check.id} spacing={12}>
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[lineLimit(1)]}>
                  {t(REMOTE_HEALTH_CHECK_TITLES[check.id] ?? check.id)}
                </Text>
                <Text
                  modifiers={[
                    font({ textStyle: "footnote" }),
                    foregroundStyle("secondary"),
                    lineLimit(3),
                  ]}
                >
                  {check.message}
                </Text>
              </VStack>
              <Spacer />
              <Text modifiers={[foregroundStyle(STATUS_COLOR[check.status])]}>
                {t(REMOTE_HEALTH_STATUS_LABELS[check.status])}
              </Text>
            </HStack>
          ))
        : null}
      <Button onPress={refresh} modifiers={[disabled(isPending)]}>
        <HStack spacing={8}>
          <Text>{isPending ? t("Checking") : t("Check again")}</Text>
          <Spacer />
          {isPending ? <ProgressView /> : null}
        </HStack>
      </Button>
      <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
        {view.kind === "unavailable"
          ? t("The connection could not be checked.")
          : t("Repair problems from desktop or web Settings.")}
      </Text>
    </DisclosureGroup>
  );
}
