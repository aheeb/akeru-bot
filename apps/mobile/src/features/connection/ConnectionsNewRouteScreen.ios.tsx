/**
 * Add Environment on iPhone, as a SwiftUI form: the host and pairing code of an
 * Akeru Bot server, filled by pasting its pairing link or scanning its QR code.
 * The camera preview is the one React Native view, since SwiftUI has no scanner.
 *
 * @module features/connection/ConnectionsNewRouteScreen
 */
import {
  Button,
  ContentUnavailableView,
  Host,
  HStack,
  LabeledContent,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/swift-ui";
import {
  autocorrectionDisabled,
  buttonStyle,
  disabled,
  keyboardType,
  listRowBackground,
  multilineTextAlignment,
  onSubmit,
  submitLabel,
  textInputAutocapitalization,
} from "@expo/ui/swift-ui/modifiers";
import { useHeaderHeight } from "@react-navigation/elements";
import type { StaticScreenProps } from "@react-navigation/native";
import { CameraView } from "expo-camera";
import { useEffect, useRef } from "react";
import { View } from "react-native";

import { AppText } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { NativeHeaderToolbar, NativeStackScreenOptions } from "../../native/StackHeader";
import { FormNote, StatusFormHost } from "../settings/statusForm.ios";
import { useAddEnvironmentForm, type ConnectionsNewRouteParams } from "./useAddEnvironmentForm";

const PLAIN_INPUT = [
  textInputAutocapitalization("never"),
  autocorrectionDisabled(),
  multilineTextAlignment("trailing"),
];

/**
 * A SwiftUI text field whose value can also change from outside, such as a
 * scanned QR code or a pasted link split across both fields. Only a value the
 * field did not just report is written back, so typing never jumps the cursor.
 */
function useSyncedNativeText(value: string) {
  const state = useNativeState(value);
  const reported = useRef(value);
  useEffect(() => {
    if (value === reported.current) return;
    reported.current = value;
    state.set(value);
  }, [state, value]);
  const report = (text: string) => {
    reported.current = text;
  };
  return { state, report };
}

export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const { t } = useMobileI18n();
  const headerIconColor = useThemeColor("--color-icon");
  const form = useAddEnvironmentForm(route.params ?? {});
  const host = useSyncedNativeText(form.hostInput);
  const code = useSyncedNativeText(form.codeInput);
  const toggleScanner = () => {
    if (form.showScanner) form.closeScanner();
    else void form.openScanner();
  };
  const submit = () => {
    if (!form.connectDisabled) void form.handleSubmit();
  };

  return (
    <>
      <NativeStackScreenOptions
        options={{ title: form.showScanner ? t("Scan QR Code") : t("Add Computer") }}
      />
      <NativeHeaderToolbar placement="right">
        <NativeHeaderToolbar.Button
          icon={form.showScanner ? "xmark" : "qrcode.viewfinder"}
          accessibilityLabel={form.showScanner ? t("Close scanner") : t("Scan QR Code")}
          onPress={toggleScanner}
          separateBackground
          tintColor={headerIconColor}
        />
      </NativeHeaderToolbar>
      {form.showScanner && form.cameraGranted ? (
        <QrScanner onScan={form.handleQrScan} onClose={form.closeScanner} />
      ) : (
        <StatusFormHost>
          {form.showScanner ? (
            <>
              <Section>
                <ContentUnavailableView
                  title={t("Camera access needed")}
                  systemImage="camera"
                  description={t("Camera permission is required to scan a QR code.")}
                  modifiers={[listRowBackground("clear")]}
                />
              </Section>
              <Section>
                <Button
                  systemImage="camera"
                  label={t("Allow camera")}
                  onPress={() => void form.openScanner()}
                />
                <Button
                  systemImage="keyboard"
                  label={t("Enter Manually")}
                  onPress={form.closeScanner}
                />
              </Section>
            </>
          ) : (
            <>
              <Section
                footer={
                  <Text>
                    {t(
                      "Open Akeru Bot on your computer and copy its pairing link, or scan its QR code. Pasting the link into Host fills in both fields.",
                    )}
                  </Text>
                }
              >
                <LabeledContent label={t("Host")}>
                  <TextField
                    text={host.state}
                    placeholder="192.168.1.100:8080"
                    onTextChange={(value) => {
                      host.report(value);
                      form.handleHostChange(value);
                    }}
                    modifiers={[...PLAIN_INPUT, keyboardType("url")]}
                  />
                </LabeledContent>
                <LabeledContent label={t("Pairing code")}>
                  <TextField
                    text={code.state}
                    placeholder="abc-123-xyz"
                    onTextChange={(value) => {
                      code.report(value);
                      form.handleCodeChange(value);
                    }}
                    modifiers={[...PLAIN_INPUT, submitLabel("go"), onSubmit(submit)]}
                  />
                </LabeledContent>
              </Section>
              {form.pairingConnectionError ? (
                <Section>
                  <FormNote tone="error" text={form.pairingConnectionError} />
                </Section>
              ) : null}
              <Section>
                <Button onPress={submit} modifiers={[disabled(form.connectDisabled)]}>
                  <HStack spacing={8}>
                    <Text>{form.isSubmitting ? t("Pairing…") : t("Add Computer")}</Text>
                    <Spacer />
                    {form.isSubmitting ? <ProgressView /> : null}
                  </HStack>
                </Button>
                <Button
                  systemImage="qrcode.viewfinder"
                  label={t("Scan QR Code")}
                  onPress={() => void form.openScanner()}
                />
              </Section>
            </>
          )}
        </StatusFormHost>
      )}
    </>
  );
}

/** The camera preview, with a way back to typing for sheets that show no header. */
function QrScanner(props: {
  readonly onScan: (result: { readonly data: string }) => void;
  readonly onClose: () => void;
}) {
  const { t } = useMobileI18n();
  const headerHeight = useHeaderHeight();
  return (
    <View
      className="flex-1 gap-4 bg-sheet px-5"
      style={{ paddingTop: (NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0) + 16 }}
    >
      <View className="overflow-hidden rounded-[24px] border-continuous">
        <CameraView
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={props.onScan}
          style={{ aspectRatio: 1, width: "100%" }}
        />
      </View>
      <AppText className="text-center text-[15px] text-foreground-muted">
        {t("Point the camera at the pairing QR code in Akeru Bot on your computer.")}
      </AppText>
      <Host matchContents style={{ alignSelf: "center" }}>
        <Button
          systemImage="keyboard"
          label={t("Enter Manually")}
          onPress={props.onClose}
          modifiers={[buttonStyle("bordered")]}
        />
      </Host>
    </View>
  );
}
