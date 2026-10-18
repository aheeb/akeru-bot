/**
 * "Message a bot": pick a bot or group to open its latest chat, or start a
 * fresh one. From the share sheet, the picked chat receives the shared text,
 * links, and images in its composer, ready to send.
 *
 * @module features/home/MessageBotRouteScreen
 */
import { DEFAULT_LOCAL_EXECUTION_MODE, type EnvironmentId, type ThreadId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { Atom } from "effect/unstable/reactivity";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Platform, Pressable, View } from "react-native";

import { AndroidScreenHeader } from "../../components/AndroidScreenHeader";
import { AppText } from "../../components/AppText";
import { SymbolView } from "../../components/AppSymbol";
import { GlassSurface } from "../../components/GlassSurface";
import { useThemeColor } from "../../lib/useThemeColor";
import { environmentCatalog } from "../../connection/catalog";
import { useMobileI18n } from "../../lib/i18n";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { environmentBotsAtom, environmentGroupsAtom } from "../../state/bots";
import { useThreadShells } from "../../state/entities";
import { mergeComposerDraftContent } from "../../state/use-composer-drafts";
import { useStartBotChat } from "../../state/use-create-bot";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { incomingShareComposerContent } from "../sharing/incoming-share-chat";
import type { IncomingShareDraft } from "../sharing/incoming-share-model";
import { useIncomingShare } from "../sharing/IncomingShareProvider";
import {
  buildMessageBotTargets,
  type MessageBotEnvironment,
  type MessageBotTarget,
} from "./message-bot-targets";
import { MessageBotList } from "./MessageBotList";

type MessageBotRouteParams = {
  readonly incomingShareId?: string | string[];
};

const messageBotEnvironmentsAtom = Atom.make(
  (get): ReadonlyArray<MessageBotEnvironment> =>
    [...get(environmentCatalog.catalogValueAtom).entries.keys()].map((environmentId) => ({
      environmentId,
      bots: get(environmentBotsAtom(environmentId)),
      groups: get(environmentGroupsAtom(environmentId)),
    })),
).pipe(Atom.withLabel("mobile-message-bot-environments"));

type ChatRef = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

export function MessageBotRouteScreen({
  route,
}: StaticScreenProps<MessageBotRouteParams | undefined>) {
  const { plural, t } = useMobileI18n();
  const navigation = useNavigation();
  const iconColor = String(useThemeColor("--color-icon"));
  const threads = useThreadShells();
  const environments = useAtomValue(messageBotEnvironmentsAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const { consumeShare, getShare } = useIncomingShare();
  const startChat = useStartBotChat();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const shareId = Array.isArray(route.params?.incomingShareId)
    ? route.params.incomingShareId[0]
    : route.params?.incomingShareId;
  const share = shareId ? getShare(shareId) : null;
  const { bots, groups } = useMemo(
    () => buildMessageBotTargets(environments, threads),
    [environments, threads],
  );
  const spansEnvironments =
    new Set([...bots, ...groups].map((target) => target.environmentId)).size > 1;
  const environmentLabelFor = (target: MessageBotTarget) =>
    spansEnvironments
      ? (savedConnectionsById[target.environmentId]?.environmentLabel ?? null)
      : null;
  const title = share ? t("Share to a bot") : t("Message a bot");
  const shareHint = share ? t("What you shared goes into the chat you pick, ready to send.") : null;

  /** The target's latest chat, or a new one when asked for or when it has none. */
  const resolveChat = async (target: MessageBotTarget, fresh: boolean): Promise<ChatRef | null> => {
    if (!fresh && target.latestChat) {
      return { environmentId: target.environmentId, threadId: target.latestChat.threadId };
    }
    const result = await startChat({
      environmentId: target.environmentId,
      owner: target.owner,
      runtimeMode: target.runtimeMode ?? DEFAULT_LOCAL_EXECUTION_MODE,
    });
    if (result.ok) return result;
    Alert.alert(
      t("Could not open chat"),
      result.reason === "no-project"
        ? t("Finish setting up Akeru Bot on your computer first.")
        : result.reason === "no-model"
          ? t("Connect a model provider in Settings first.")
          : t("Check the connection and try again."),
    );
    return null;
  };

  /** Moves the share into the chat's composer draft, then clears it from the inbox. */
  const importShare = async (incoming: IncomingShareDraft, chat: ChatRef): Promise<boolean> => {
    try {
      const { skippedAttachmentCount } = await mergeComposerDraftContent(
        scopedThreadKey(chat.environmentId, chat.threadId),
        incomingShareComposerContent(incoming),
      );
      await consumeShare(incoming.id);
      const warnings = [...incoming.warnings];
      if (skippedAttachmentCount > 0) {
        warnings.push(
          plural(skippedAttachmentCount, {
            one: "{count} shared image was skipped because this draft reached the attachment limit.",
            other:
              "{count} shared images were skipped because this draft reached the attachment limit.",
          }),
        );
      }
      if (warnings.length > 0) {
        Alert.alert(t("Some shared content was skipped"), warnings.join("\n"));
      }
      return true;
    } catch (error) {
      Alert.alert(
        t("Could not import shared content"),
        error instanceof Error ? error.message : t("The shared content could not be saved."),
      );
      return false;
    }
  };

  const busyRef = useRef(false);
  const choose = async (target: MessageBotTarget, fresh: boolean): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey(target.key);
    try {
      const chat = await resolveChat(target, fresh);
      if (!chat || !mountedRef.current) return;
      if (share && !(await importShare(share, chat))) return;
      navigation.dispatch(
        StackActions.replace("Thread", {
          environmentId: chat.environmentId,
          threadId: chat.threadId,
        }),
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const list = (
    <MessageBotList
      bots={bots}
      groups={groups}
      environmentLabelFor={environmentLabelFor}
      shareHint={shareHint}
      busyKey={busyKey}
      onOpen={(target) => void choose(target, false)}
      onNewChat={(target) => void choose(target, true)}
    />
  );

  if (Platform.OS === "android") {
    return (
      <View className="flex-1 bg-sheet">
        <NativeStackScreenOptions options={{ headerShown: false }} />
        <AndroidScreenHeader title={title} onBack={() => navigation.goBack()} />
        {list}
      </View>
    );
  }

  return (
    <View className="flex-1 bg-sheet-solid">
      {/* Same chrome as the Settings sheet: a centered title and a glass close button. */}
      <View className="flex-row items-center justify-center px-4 pb-2 pt-4">
        <AppText className="font-t3-bold text-[17px]">{title}</AppText>
        <Pressable
          accessibilityLabel={t("Close")}
          accessibilityRole="button"
          className="absolute right-4 top-3"
          hitSlop={8}
          onPress={() => navigation.goBack()}
        >
          <GlassSurface
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SymbolView name="xmark" size={17} weight="medium" tintColor={iconColor} />
          </GlassSurface>
        </Pressable>
      </View>
      {list}
    </View>
  );
}
