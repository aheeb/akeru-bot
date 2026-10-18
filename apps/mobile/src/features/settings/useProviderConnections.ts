/**
 * State and actions behind Provider connections on every platform: the
 * provider rows, browser and device-code sign-in with polling, pasted
 * authorization codes, API keys with an optional base URL, health checks, and
 * disconnecting.
 *
 * @module features/settings/useProviderConnections
 */
import {
  anyProviderHealthChecking,
  apiKeyStartInput,
  apiKeyValidationError,
  HEALTH_CHECK_REFRESH_MS,
  PROVIDER_CONNECTIONS,
  providerSupportsBaseUrl,
} from "@akeru/client-runtime/provider-auth";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@akeru/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProviderInstanceId,
  SubscriptionAuthLoginProgress,
  SubscriptionAuthStartResult,
  SubscriptionProviderId,
  SubscriptionProviderStatus,
} from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useState } from "react";
import { Linking } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { copySignInCode } from "./copySignInCode";
import { settingsCommandError } from "./statusTone";

const RETRY_POLL_MS = 5000;

export type ProviderConnectionEntry = {
  readonly provider: (typeof PROVIDER_CONNECTIONS)[number];
  readonly status: SubscriptionProviderStatus | undefined;
  readonly instanceId: ProviderInstanceId | undefined;
};

export function useProviderConnections(environmentId: EnvironmentId) {
  const { t } = useMobileI18n();
  const query = useEnvironmentQuery(
    serverEnvironment.subscriptionAuth({ environmentId, input: {} }),
  );
  const serverProviders = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.providers;
  const start = useAtomCommand(serverEnvironment.startSubscriptionAuth, { reportFailure: false });
  const complete = useAtomCommand(serverEnvironment.completeSubscriptionAuth, {
    reportFailure: false,
  });
  const poll = useAtomCommand(serverEnvironment.pollSubscriptionAuth, { reportFailure: false });
  const cancel = useAtomCommand(serverEnvironment.cancelSubscriptionAuth, { reportFailure: false });
  const logout = useAtomCommand(serverEnvironment.logoutSubscriptionAuth, { reportFailure: false });
  const test = useAtomCommand(serverEnvironment.testSubscriptionAuth, { reportFailure: false });
  const [flow, setFlow] = useState<SubscriptionAuthStartResult | null>(null);
  const [keyProvider, setKeyProvider] = useState<SubscriptionProviderId | null>(null);
  const [activeInstanceId, setActiveInstanceId] = useState<ProviderInstanceId | undefined>();
  const [code, setCode] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const commandError = useCallback(
    (result: AtomCommandResult<unknown, unknown>) =>
      result._tag === "Failure"
        ? settingsCommandError(squashAtomCommandFailure(result), t, t("The request failed."))
        : t("The request failed."),
    [t],
  );

  const settle = useCallback(
    (progress: SubscriptionAuthLoginProgress) => {
      if (progress.status === "connected") {
        setFlow(null);
        setCode("");
        setActiveInstanceId(undefined);
        query.refresh();
        return true;
      }
      if (progress.status === "failed") setError(progress.error);
      return progress.status !== "pending";
    },
    [query],
  );

  // The server checks health right after a login stores credentials. Refresh until
  // that check lands so the row does not stay on "Checking health…".
  useEffect(() => {
    if (!anyProviderHealthChecking(query.data?.providers)) return;
    const timer = setTimeout(() => query.refresh(), HEALTH_CHECK_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [query, query.data]);

  useEffect(() => {
    if (!flow || flow.completion !== "poll") return;
    let cancelled = false;
    let pollFailed = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const result = await poll({ environmentId, input: { loginId: flow.loginId } });
      if (cancelled) return;
      if (result._tag !== "Success") {
        // A dropped request must not end the login; the next check picks up the approval.
        if (result._tag === "Failure") {
          pollFailed = true;
          setError(commandError(result));
        }
        timer = setTimeout(check, RETRY_POLL_MS);
        return;
      }
      if (pollFailed) {
        pollFailed = false;
        setError(null);
      }
      if (settle(result.value)) return;
      if (result.value.status === "pending")
        timer = setTimeout(check, Math.max(1000, result.value.nextPollMs));
    };
    timer = setTimeout(check, 1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [commandError, flow, environmentId, poll, settle]);

  const openUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      setError(t("Could not open the sign-in page. Try Open sign-in again."));
    }
  };

  const openKey = (provider: SubscriptionProviderId, instanceId?: ProviderInstanceId) => {
    setError(null);
    setCode("");
    setActiveInstanceId(instanceId);
    setBaseUrl(
      providerSupportsBaseUrl(provider)
        ? ((instanceId
            ? query.data?.accounts.find(
                (status) => status.provider === provider && status.instanceId === instanceId,
              )
            : query.data?.providers.find((status) => status.provider === provider)
          )?.baseUrl ?? "")
        : "",
    );
    setKeyProvider(provider);
  };

  const connect = async (provider: SubscriptionProviderId, instanceId?: ProviderInstanceId) => {
    if (provider === "opencode-go") {
      openKey(provider, instanceId);
      return;
    }
    setError(null);
    setCode("");
    setActiveInstanceId(instanceId);
    setBusy(true);
    const result = await start({
      environmentId,
      input: { provider, ...(instanceId ? { instanceId } : {}) },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(commandError(result));
      return;
    }
    if (result._tag !== "Success") return;
    setCopyState("idle");
    setFlow(result.value);
    if (result.value.url) await openUrl(result.value.url);
  };

  const saveKey = async () => {
    if (!keyProvider || busy) return;
    const validation = apiKeyValidationError(code, baseUrl);
    setError(validation ? t(validation) : null);
    if (validation) return;
    setBusy(true);
    const started = await start({
      environmentId,
      input: {
        ...apiKeyStartInput(keyProvider, baseUrl),
        ...(activeInstanceId ? { instanceId: activeInstanceId } : {}),
      },
    });
    if (started._tag !== "Success") {
      setBusy(false);
      if (started._tag === "Failure") setError(commandError(started));
      return;
    }
    const result = await complete({
      environmentId,
      input: { loginId: started.value.loginId, code: code.trim() },
    });
    setBusy(false);
    if (result._tag === "Success" && result.value.status === "connected") {
      setKeyProvider(null);
      setCode("");
      setBaseUrl("");
      setActiveInstanceId(undefined);
      query.refresh();
    } else {
      if (result._tag === "Failure") setError(commandError(result));
      else if (result._tag === "Success")
        setError(
          result.value.status === "failed"
            ? result.value.error
            : t("The key was not saved. Try again."),
        );
      await cancel({ environmentId, input: { loginId: started.value.loginId } });
    }
  };

  const finish = async () => {
    if (!flow || busy) return;
    setError(null);
    setBusy(true);
    const result = await complete({ environmentId, input: { loginId: flow.loginId, code } });
    setBusy(false);
    if (result._tag === "Success") settle(result.value);
    else if (result._tag === "Failure") setError(commandError(result));
  };

  const cancelLogin = async () => {
    const login = flow;
    setFlow(null);
    setKeyProvider(null);
    setCode("");
    setBaseUrl("");
    setActiveInstanceId(undefined);
    setError(null);
    if (login) {
      const result = await cancel({ environmentId, input: { loginId: login.loginId } });
      if (result._tag === "Failure") setError(commandError(result));
    }
  };

  const runAction = async (
    provider: SubscriptionProviderId,
    action: "disconnect" | "test",
    instanceId?: ProviderInstanceId,
  ) => {
    setError(null);
    setBusy(true);
    const result = await (action === "disconnect" ? logout : test)({
      environmentId,
      input: { provider, ...(instanceId ? { instanceId } : {}) },
    });
    setBusy(false);
    if (result._tag === "Success") query.refresh();
    else if (result._tag === "Failure") setError(commandError(result));
  };

  const copyCode = () => {
    const userCode = flow?.userCode;
    if (!userCode) return;
    void copySignInCode(userCode).then((copied) => setCopyState(copied ? "copied" : "failed"));
  };

  /** Each provider's default connection, then any extra accounts on other instances. */
  const entries: ReadonlyArray<ProviderConnectionEntry> = PROVIDER_CONNECTIONS.flatMap(
    (provider) => [
      {
        provider,
        status: query.data?.providers.find((entry) => entry.provider === provider.id),
        instanceId: undefined,
      },
      ...(query.data?.accounts
        .filter((entry) => entry.provider === provider.id)
        .map((status) => ({ provider, status, instanceId: status.instanceId })) ?? []),
    ],
  );

  const activeProvider = keyProvider ?? flow?.provider;
  const activeLabel = PROVIDER_CONNECTIONS.find(
    (provider) => provider.id === activeProvider,
  )?.label;

  return {
    query,
    serverProviders,
    entries,
    flow,
    keyProvider,
    activeProvider,
    activeLabel,
    code,
    setCode,
    baseUrl,
    setBaseUrl,
    busy,
    error,
    copyState,
    copyCode,
    openUrl,
    openKey,
    connect,
    saveKey,
    finish,
    cancelLogin,
    runAction,
  };
}
