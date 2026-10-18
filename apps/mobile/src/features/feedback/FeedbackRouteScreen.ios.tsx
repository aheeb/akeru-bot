/**
 * The feedback sheet on iPhone: a SwiftUI form with the screenshot, what
 * should change, and the project whose coding chat picks it up. Send queues
 * a new project chat through the outbox, so it also works offline.
 *
 * @module features/feedback/FeedbackRouteScreen
 */
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@akeru/contracts";
import {
  Button,
  HStack,
  Picker,
  RNHostView,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
  ZStack,
} from "@expo/ui/swift-ui";
import { frame, lineLimit, pickerStyle, tag, tint } from "@expo/ui/swift-ui/modifiers";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import * as Updates from "expo-updates";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable } from "react-native";
import ImageViewing from "react-native-image-viewing";

import { estimateBase64ByteSize } from "../../lib/base64";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { type DraftComposerImageAttachment, pickComposerImages } from "../../lib/composerImages";
import { useMobileI18n } from "../../lib/i18n";
import { uuidv4 } from "../../lib/uuid";
import { IOS_SWITCH_GREEN } from "../../native/iosColors";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { DetailsFormHost } from "../bots/chatDetailsForm.ios";
import { withNativeGlassHeaderItem } from "../layout/native-glass-header-items";
import { showFeedbackBanner } from "./feedbackBannerStore";
import {
  buildFeedbackMessageText,
  buildFeedbackQueuedMessage,
  chooseFeedbackProject,
  feedbackProjectKey,
  resolveFeedbackModelSelection,
  type FeedbackContext,
} from "./feedbackMessage";
import { useFeedbackPreferences, useSetFeedbackProjectKey } from "./feedbackPreferences";
import type { FeedbackRouteParams } from "./feedbackRoute";
import { discardCapturedScreen } from "./nativeFeedback";

const THUMBNAIL_HEIGHT = 120;
/** iPhone portrait, for picked photos whose size is unknown. */
const DEFAULT_ASPECT_RATIO = 9 / 19.5;

interface FeedbackScreenshot {
  readonly previewUri: string;
  readonly aspectRatio: number;
  /** Ready to send when picked from Photos; read from the capture file on send otherwise. */
  readonly attachment: DraftComposerImageAttachment | null;
}

function initialScreenshot(params: FeedbackRouteParams): FeedbackScreenshot | null {
  if (!params.screenshotUri) return null;
  const { screenshotWidth: width, screenshotHeight: height } = params;
  return {
    previewUri: params.screenshotUri,
    aspectRatio: width && height ? width / height : DEFAULT_ASPECT_RATIO,
    attachment: null,
  };
}

async function screenshotAttachment(
  screenshot: FeedbackScreenshot,
): Promise<DraftComposerImageAttachment | null> {
  if (screenshot.attachment) return screenshot.attachment;
  const { File } = await import("expo-file-system");
  const base64 = await new File(screenshot.previewUri).base64();
  const sizeBytes = estimateBase64ByteSize(base64);
  if (sizeBytes <= 0 || sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
  const dataUrl = `data:image/jpeg;base64,${base64}`;
  return {
    id: uuidv4(),
    type: "image",
    name: "screenshot.jpg",
    mimeType: "image/jpeg",
    sizeBytes,
    dataUrl,
    // The capture file is replaced by the next capture; the queued chat keeps its own copy.
    previewUri: dataUrl,
  };
}

function feedbackContext(screen: string | undefined): FeedbackContext {
  return {
    screen: screen ?? "unknown",
    appName: Constants.expoConfig?.name ?? "Akeru",
    appVersion: Constants.expoConfig?.version ?? "0.0.0",
    updateId: Updates.isEmbeddedLaunch ? null : (Updates.updateId ?? null),
    iosVersion: String(Platform.Version),
  };
}

export function FeedbackRouteScreen({ route }: StaticScreenProps<FeedbackRouteParams | undefined>) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const params = route.params ?? {};
  const projects = useProjects();
  const preferences = useFeedbackPreferences();
  const saveProjectKey = useSetFeedbackProjectKey();
  const [pickedProjectKey, setPickedProjectKey] = useState<string | null>(null);
  const project = chooseFeedbackProject(projects, pickedProjectKey ?? preferences.projectKey);
  const environmentId = project?.environmentId ?? null;
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const subscriptionAuth = useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.subscriptionAuth({ environmentId, input: {} }),
  );
  const modelSelection = project
    ? resolveFeedbackModelSelection(serverConfig, project, subscriptionAuth.data?.providers)
    : null;

  const textState = useNativeState("");
  const [text, setText] = useState("");
  const [screenshot, setScreenshot] = useState(() => initialScreenshot(params));
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sending, setSending] = useState(false);
  // A send has already read the capture into the message, so the file goes
  // when the sheet closes either way.
  const capturedUri = params.screenshotUri;
  useEffect(
    () => () => {
      if (capturedUri) discardCapturedScreen(capturedUri);
    },
    [capturedUri],
  );
  const canSend = text.trim().length > 0 && project !== null && !sending;

  const attachFromPhotos = async () => {
    // One free slot makes the picker take a single photo.
    const result = await pickComposerImages({
      existingCount: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1,
    });
    const image = result.images[0];
    if (image) {
      setScreenshot({
        previewUri: image.previewUri,
        aspectRatio: DEFAULT_ASPECT_RATIO,
        attachment: image,
      });
      setIncludeScreenshot(true);
    } else if (result.error) {
      Alert.alert(t("Could not attach screenshot"), result.error);
    }
  };

  const send = async () => {
    if (!canSend || !project) return;
    if (!modelSelection) {
      Alert.alert(
        t("Could not send feedback"),
        t("No models available. Check your provider connection in Settings."),
      );
      return;
    }
    setSending(true);
    let message: ReturnType<typeof buildFeedbackQueuedMessage>;
    try {
      const attachment =
        includeScreenshot && screenshot ? await screenshotAttachment(screenshot) : null;
      message = buildFeedbackQueuedMessage({
        project,
        text: buildFeedbackMessageText(text, feedbackContext(params.screen)),
        modelSelection,
        attachments: attachment ? [attachment] : [],
        metadata: makeTurnCommandMetadata(),
      });
      await enqueueThreadOutboxMessage(message);
    } catch (error) {
      setSending(false);
      Alert.alert(
        t("Could not send feedback"),
        error instanceof Error ? error.message : t("The feedback could not be saved."),
      );
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showFeedbackBanner({
      kind: "sent",
      projectTitle: project.title,
      environmentId: project.environmentId,
      projectId: project.id,
      threadId: message.threadId,
      messageId: message.messageId,
    });
    navigation.goBack();
  };

  // Header items are built when the options apply, so Send reads the latest
  // draft through a ref instead of the closure it was created with.
  const sendRef = useRef(send);
  useLayoutEffect(() => {
    sendRef.current = send;
  });
  const cancelLabel = t("Cancel");
  const sendLabel = t("Send");
  const headerOptions = {
    title: t("Send feedback"),
    unstable_headerLeftItems: () => [
      withNativeGlassHeaderItem({
        type: "button" as const,
        label: "",
        accessibilityLabel: cancelLabel,
        icon: { type: "sfSymbol" as const, name: "xmark" as never },
        onPress: () => navigation.goBack(),
      }),
    ],
    unstable_headerRightItems: () => [
      withNativeGlassHeaderItem({
        type: "button" as const,
        label: "",
        accessibilityLabel: sendLabel,
        icon: { type: "sfSymbol" as const, name: "checkmark" as never },
        disabled: !canSend,
        variant: "prominent" as const,
        onPress: () => void sendRef.current(),
      }),
    ],
  };

  // No project is ever picked for the person: without a remembered or Akeru
  // project, Send waits until they choose one.
  const projectFooter = project
    ? t("A coding chat in {project} picks this up. The fix arrives as an app update.", {
        project: project.title,
      })
    : projects.length > 0
      ? t("Choose a project")
      : t("Add a project to this environment first.");
  const thumbnailWidth = Math.round(THUMBNAIL_HEIGHT * (screenshot?.aspectRatio ?? 1));

  return (
    <>
      <NativeStackScreenOptions
        options={headerOptions}
        optionsVersion={`${canSend}|${cancelLabel}|${sendLabel}`}
      />
      <DetailsFormHost>
        <Section>
          {screenshot ? (
            <HStack>
              {/* A fixed frame: a hosted view sized by its contents reports late and lands off-center. */}
              <ZStack modifiers={[frame({ width: thumbnailWidth, height: THUMBNAIL_HEIGHT })]}>
                <RNHostView>
                  <Pressable
                    accessibilityRole="imagebutton"
                    accessibilityLabel={t("View screenshot")}
                    onPress={() => setPreviewOpen(true)}
                  >
                    <ExpoImage
                      source={{ uri: screenshot.previewUri }}
                      contentFit="cover"
                      style={{
                        width: thumbnailWidth,
                        height: THUMBNAIL_HEIGHT,
                        borderRadius: 12,
                        opacity: includeScreenshot ? 1 : 0.4,
                      }}
                    />
                  </Pressable>
                </RNHostView>
              </ZStack>
              <Spacer />
            </HStack>
          ) : null}
          {screenshot ? (
            <Toggle
              label={t("Include screenshot")}
              isOn={includeScreenshot}
              onIsOnChange={setIncludeScreenshot}
              modifiers={[tint(IOS_SWITCH_GREEN)]}
            />
          ) : (
            <Button label={t("Attach a screenshot")} onPress={() => void attachFromPhotos()} />
          )}
        </Section>
        <Section>
          <TextField
            text={textState}
            autoFocus
            axis="vertical"
            placeholder={t("What should change?")}
            onTextChange={setText}
            modifiers={[lineLimit({ min: 4, max: 12 })]}
          />
        </Section>
        <Section footer={<Text>{projectFooter}</Text>}>
          {projects.length > 0 ? (
            <Picker
              label={t("Project")}
              selection={project ? feedbackProjectKey(project) : ""}
              onSelectionChange={(key: string) => {
                if (key === "") return;
                setPickedProjectKey(key);
                saveProjectKey(key);
              }}
              modifiers={[pickerStyle("menu")]}
            >
              {project ? null : <Text modifiers={[tag("")]}>{t("Choose")}</Text>}
              {projects.map((candidate) => {
                const key = feedbackProjectKey(candidate);
                return (
                  <Text key={key} modifiers={[tag(key)]}>
                    {candidate.title}
                  </Text>
                );
              })}
            </Picker>
          ) : null}
        </Section>
      </DetailsFormHost>
      <ImageViewing
        images={screenshot ? [{ uri: screenshot.previewUri }] : []}
        imageIndex={0}
        visible={previewOpen && screenshot !== null}
        onRequestClose={() => setPreviewOpen(false)}
        swipeToCloseEnabled
        doubleTapToZoomEnabled
      />
    </>
  );
}
