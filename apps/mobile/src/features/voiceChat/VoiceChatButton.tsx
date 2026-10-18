import { ControlPill } from "../../components/ControlPill";
import { ComposerToolbarButton } from "../../components/ComposerToolbar";
import { useMobileI18n } from "../../lib/i18n";
import { useVoiceChatControls } from "./VoiceChatContext";

/** "Start voice chat" next to dictation in an empty composer; absent when voice chat cannot start. */
export function VoiceChatButton(props: { readonly appearance: "pill" | "toolbar" }) {
  const { t } = useMobileI18n();
  const controls = useVoiceChatControls();
  if (!controls || controls.availability === "hidden" || controls.active) return null;
  const label = t("Start voice chat");
  const hint = t("Talk with the bot out loud. It listens, replies, and listens again.");
  return props.appearance === "pill" ? (
    <ControlPill
      accessibilityLabel={label}
      accessibilityHint={hint}
      className="mr-2"
      icon="waveform"
      onPress={controls.start}
    />
  ) : (
    <ComposerToolbarButton
      accessibilityLabel={label}
      accessibilityHint={hint}
      className="mr-2"
      icon="waveform"
      onPress={controls.start}
      showChevron={false}
    />
  );
}
