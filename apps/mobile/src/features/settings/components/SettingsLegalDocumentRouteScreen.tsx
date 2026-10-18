import { type NavigationProp, type ParamListBase, useNavigation } from "@react-navigation/native";
import { useCallback, useLayoutEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, View } from "react-native";
import { WebView } from "react-native-webview";

import { LoadingStrip } from "../../../components/LoadingStrip";
import { SymbolView } from "../../../components/AppSymbol";
import { useMobileI18n } from "../../../lib/i18n";
import { useThemeColor } from "../../../lib/useThemeColor";
import { withNativeGlassHeaderItem } from "../../layout/native-glass-header-items";
import { isLegalDocumentUrl, LEGAL_URL } from "../lib/legal-document-url";
import { LegalDocumentError } from "./LegalDocumentError";

export function SettingsLegalDocumentCloseHeaderButton() {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const iconColor = useThemeColor("--color-icon");

  return (
    <Pressable
      accessibilityLabel={t("Close")}
      accessibilityRole="button"
      hitSlop={12}
      onPress={() => navigation.goBack()}
      className="p-2 active:opacity-60"
    >
      <SymbolView
        name="xmark"
        size={18}
        tintColor={iconColor}
        type="monochrome"
        weight="semibold"
      />
    </Pressable>
  );
}

export function SettingsLegalDocumentExternalHeaderButton({
  externalUrl = LEGAL_URL,
}: {
  readonly externalUrl?: string;
}) {
  const { t } = useMobileI18n();
  const iconColor = useThemeColor("--color-icon");
  const safeExternalUrl = isLegalDocumentUrl(externalUrl) ? externalUrl : LEGAL_URL;

  return (
    <Pressable
      accessibilityLabel={t("Open in Browser")}
      accessibilityRole="button"
      hitSlop={12}
      onPress={() => void Linking.openURL(safeExternalUrl).catch(() => undefined)}
      className="p-2 active:opacity-60"
    >
      <SymbolView
        name="safari"
        size={19}
        tintColor={iconColor}
        type="monochrome"
        weight="regular"
      />
    </Pressable>
  );
}

interface SettingsLegalDocumentRouteScreenProps {
  readonly documentUrl: string;
}

export function SettingsLegalDocumentRouteScreen({
  documentUrl,
}: SettingsLegalDocumentRouteScreenProps) {
  const { t } = useMobileI18n();
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const [reloadKey, setReloadKey] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [externalUrl, setExternalUrl] = useState(documentUrl);
  const renderExternalHeaderButton = useCallback(
    () => <SettingsLegalDocumentExternalHeaderButton externalUrl={externalUrl} />,
    [externalUrl],
  );
  const openExternalUrl = useCallback((url: string) => {
    void Linking.openURL(url).catch(() => undefined);
  }, []);

  useLayoutEffect(() => {
    if (Platform.OS !== "ios") {
      navigation.setOptions({ headerRight: renderExternalHeaderButton });
      return;
    }
    // iOS: native glass ✕ and Safari buttons in place of the drawn ones.
    const safeExternalUrl = isLegalDocumentUrl(externalUrl) ? externalUrl : LEGAL_URL;
    navigation.setOptions({
      headerLeft: undefined,
      headerRight: undefined,
      unstable_headerLeftItems: () => [
        withNativeGlassHeaderItem({
          type: "button" as const,
          label: "",
          accessibilityLabel: t("Close"),
          icon: { type: "sfSymbol" as const, name: "xmark" as never },
          onPress: () => navigation.goBack(),
        }),
      ],
      unstable_headerRightItems: () => [
        withNativeGlassHeaderItem({
          type: "button" as const,
          label: "",
          accessibilityLabel: t("Open in Browser"),
          icon: { type: "sfSymbol" as const, name: "safari" as never },
          onPress: () => openExternalUrl(safeExternalUrl),
        }),
      ],
    } as object);
  }, [externalUrl, navigation, openExternalUrl, renderExternalHeaderButton, t]);

  if (loadFailed) {
    return (
      <LegalDocumentError
        title={t("Couldn't load this page")}
        message={t("Check your internet connection and try again.")}
        retryLabel={t("Try again")}
        openExternallyLabel={t("Open in Browser")}
        onRetry={() => {
          setLoadFailed(false);
          setReloadKey((value) => value + 1);
        }}
        onOpenExternally={() => openExternalUrl(documentUrl)}
      />
    );
  }

  return (
    <View className="relative flex-1 bg-sheet">
      {loadProgress > 0 && loadProgress < 1 ? <LoadingStrip progress={loadProgress} /> : null}
      <WebView
        key={reloadKey}
        source={{ uri: documentUrl }}
        originWhitelist={["http://*", "https://*", "mailto:*"]}
        cacheEnabled={false}
        cacheMode="LOAD_NO_CACHE"
        allowsBackForwardNavigationGestures
        domStorageEnabled={false}
        incognito
        javaScriptEnabled={false}
        setSupportMultipleWindows={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        startInLoadingState
        onShouldStartLoadWithRequest={(request) => {
          if (isLegalDocumentUrl(request.url)) return true;

          openExternalUrl(request.url);
          return false;
        }}
        onLoadProgress={(event) => {
          setLoadProgress(event.nativeEvent.progress);
        }}
        onLoadStart={() => {
          setLoadProgress(0.05);
          setLoadFailed(false);
        }}
        onLoadEnd={(event) => {
          if (isLegalDocumentUrl(event.nativeEvent.url)) {
            setExternalUrl(event.nativeEvent.url);
          }
          setLoadProgress(0);
        }}
        onError={() => {
          setLoadProgress(0);
          setLoadFailed(true);
        }}
        onHttpError={(event) => {
          if (!isLegalDocumentUrl(event.nativeEvent.url)) return;
          setLoadProgress(0);
          setLoadFailed(true);
        }}
        renderLoading={() => (
          <View className="absolute inset-0 items-center justify-center bg-sheet">
            <ActivityIndicator />
          </View>
        )}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
