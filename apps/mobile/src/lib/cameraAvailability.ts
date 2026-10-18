import * as Device from "expo-device";
import { Platform } from "react-native";

/** UIKit throws when asked for a camera the iOS Simulator does not have. */
export const CAN_TAKE_PHOTO = Platform.OS !== "ios" || Device.isDevice;
