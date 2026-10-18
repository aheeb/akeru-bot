/**
 * Shake, screenshot, and screen-capture hooks from the T3NativeControls
 * module. Builds without them degrade quietly: no shake, no screenshot
 * prompt, and feedback stays reachable from Settings.
 *
 * @module features/feedback/nativeFeedback
 */
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface CapturedScreen {
  /** `file://` URI of a JPEG in the caches directory. */
  readonly uri: string;
  /** Pixel size (points × scale). */
  readonly width: number;
  readonly height: number;
}

/** The caches folder the native capture writes to. */
const CAPTURE_DIRECTORY = "t3-feedback";

type FeedbackEvent = "onDeviceShake" | "onUserScreenshot";

interface NativeFeedbackControls {
  readonly captureScreen?: () => Promise<CapturedScreen>;
  readonly addListener?: (event: FeedbackEvent, listener: () => void) => { remove(): void };
}

function nativeFeedbackControls(): NativeFeedbackControls | null {
  if (Platform.OS !== "ios") return null;
  try {
    return requireOptionalNativeModule<NativeFeedbackControls>("T3NativeControls");
  } catch {
    return null;
  }
}

/** True when this build can capture the screen, and so also report shakes and screenshots. */
export function canCaptureScreen(): boolean {
  return typeof nativeFeedbackControls()?.captureScreen === "function";
}

/** Captures the key window, or null when the build or the moment does not allow it. */
export async function captureScreen(): Promise<CapturedScreen | null> {
  const capture = nativeFeedbackControls()?.captureScreen;
  if (!capture) return null;
  try {
    return await capture();
  } catch (error) {
    console.warn("[feedback] screen capture failed", error);
    return null;
  }
}

/**
 * Deletes a capture once nothing will show or send it. Only files in the
 * capture folder are touched, so a photo picked from the library is safe.
 */
export function discardCapturedScreen(uri: string): void {
  if (!uri.includes(`/${CAPTURE_DIRECTORY}/`)) return;
  void import("expo-file-system")
    .then(({ File }) => {
      const file = new File(uri);
      if (file.exists) file.delete();
    })
    .catch((error: unknown) => {
      console.warn("[feedback] could not delete a screen capture", error);
    });
}

function addFeedbackListener(event: FeedbackEvent, listener: () => void): () => void {
  const controls = nativeFeedbackControls();
  // Only builds that ship captureScreen also emit these events.
  if (!controls?.addListener || typeof controls.captureScreen !== "function") return () => {};
  const subscription = controls.addListener(event, listener);
  return () => subscription.remove();
}

export function addDeviceShakeListener(listener: () => void): () => void {
  return addFeedbackListener("onDeviceShake", listener);
}

export function addUserScreenshotListener(listener: () => void): () => void {
  return addFeedbackListener("onUserScreenshot", listener);
}
