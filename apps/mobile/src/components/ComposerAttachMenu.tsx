import type { ReactElement } from "react";

import { useMobileI18n } from "../lib/i18n";
import { ControlPillMenu } from "./ControlPill";

/**
 * "+" in the composer. With a camera available it opens the native menu of
 * Photo Library and Take Photo; otherwise it goes straight to the library.
 */
export function ComposerAttachMenu(props: {
  readonly onPickDraftImages: () => Promise<void>;
  readonly onTakeDraftPhoto?: () => Promise<void>;
  readonly children: (onPress: (() => void) | undefined) => ReactElement;
}) {
  const { t } = useMobileI18n();
  const takePhoto = props.onTakeDraftPhoto;
  if (!takePhoto) return props.children(() => void props.onPickDraftImages());
  return (
    <ControlPillMenu
      actions={[
        { id: "library", title: t("Photo Library"), image: "photo.on.rectangle" },
        { id: "camera", title: t("Take Photo"), image: "camera" },
      ]}
      onPressAction={({ nativeEvent }) => {
        void (nativeEvent.event === "camera" ? takePhoto() : props.onPickDraftImages());
      }}
    >
      {props.children(undefined)}
    </ControlPillMenu>
  );
}
