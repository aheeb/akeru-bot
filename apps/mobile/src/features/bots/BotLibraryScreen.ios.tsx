/**
 * A bot's Library on iPhone: the images and files from its chats, newest
 * first, in SwiftUI sections for Today, This week, and Older. Images sit in a
 * three-column grid like a conversation's Photos in Messages and open in the
 * full-screen viewer; files are rows that open their chat at the message.
 *
 * @module features/bots/BotLibraryScreen
 */
import {
  type BotLibraryGroupKey,
  botLibraryItemKey,
  botLibraryTimeFormat,
  formatBotLibrarySize,
  groupBotLibraryItems,
} from "@akeru/client-runtime/bot-library";
import type { AssetResource, BotId, BotLibraryItem, EnvironmentId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  Button,
  ContentUnavailableView,
  Grid,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  RNHostView,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  aspectRatio,
  disabled,
  font,
  foregroundStyle,
  frame,
  hidden,
  lineLimit,
  listRowBackground,
  listRowInsets,
  onAppear,
  onTapGesture,
  refreshable,
  truncationMode,
} from "@expo/ui/swift-ui/modifiers";
import * as Haptics from "expo-haptics";
import { type ComponentProps, use, useMemo, useState } from "react";
import { Image as NativeImage, View } from "react-native";
import ImageViewing from "react-native-image-viewing";

import { useMobileI18n } from "../../lib/i18n";
import { useAssetUrls } from "../../state/assets";
import { useBotLibrary } from "../../state/botLibrary";
import { environmentBotsAtom } from "../../state/bots";
import { DetailsFormHost } from "./chatDetailsForm.ios";
import { ChatDetailsOpenMessageContext, useChatDetailsTarget } from "./chatDetailsNavigation";

type SystemImage = NonNullable<ComponentProps<typeof Image>["systemName"]>;

const GRID_COLUMNS = 3;
const GRID_SPACING = 2;
const THUMBNAIL_PLACEHOLDER = "rgba(127, 127, 127, 0.16)";

function selectionHaptic() {
  Haptics.selectionAsync().catch(() => undefined);
}

function fileSymbol(mimeType: string): SystemImage {
  if (mimeType === "application/pdf") return "doc.richtext";
  if (mimeType.startsWith("text/") || mimeType === "application/json") return "doc.plaintext";
  return "doc";
}

export function BotLibraryScreen() {
  const target = useChatDetailsTarget();
  if (target.kind !== "bot") return <View className="flex-1 bg-sheet-solid" />;
  return <BotLibraryContent environmentId={target.environmentId} botId={target.botId} />;
}

function BotLibraryContent(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const { t, formatDate } = useMobileI18n();
  const openMessage = use(ChatDetailsOpenMessageContext);
  const bots = useAtomValue(environmentBotsAtom(props.environmentId));
  const botName = bots.find((bot) => bot.id === props.botId)?.name ?? "";
  const library = useBotLibrary(props.environmentId, props.botId);
  const now = new Date();
  const groups = groupBotLibraryItems(library.items, now);
  const images = useMemo(
    () => library.items.filter((item) => item.kind === "image"),
    [library.items],
  );
  const resources = useMemo(
    () => images.map((item): AssetResource => ({ _tag: "attachment", attachmentId: item.id })),
    [images],
  );
  const urls = useAssetUrls(props.environmentId, resources);
  const urlByKey = new Map(images.map((item, index) => [botLibraryItemKey(item), urls[index]]));
  // The viewer swipes through every image with a URL, newest first.
  const viewerImages = images.flatMap((item) => {
    const uri = urlByKey.get(botLibraryItemKey(item));
    return uri ? [{ key: botLibraryItemKey(item), uri }] : [];
  });
  const [viewerKey, setViewerKey] = useState<string | null>(null);
  const viewerIndex = viewerImages.findIndex((image) => image.key === viewerKey);

  const groupLabel = (key: BotLibraryGroupKey) => {
    switch (key) {
      case "today":
        return t("Today");
      case "this-week":
        return t("This week");
      case "older":
        return t("Older");
    }
  };

  const openImage = (item: BotLibraryItem) => {
    if (!urlByKey.get(botLibraryItemKey(item))) return;
    selectionHaptic();
    setViewerKey(botLibraryItemKey(item));
  };
  const showInChat = (item: BotLibraryItem) => {
    if (!openMessage) return;
    selectionHaptic();
    openMessage({ threadId: item.threadId, messageId: item.messageId });
  };

  return (
    <>
      <DetailsFormHost modifiers={[refreshable(async () => library.refresh())]}>
        {library.status === "loading" ? (
          <Section>
            <HStack>
              <Spacer />
              <ProgressView />
              <Spacer />
            </HStack>
          </Section>
        ) : library.status === "failed" ? (
          <>
            <Section>
              <ContentUnavailableView
                title={t("Could not load the Library")}
                systemImage="exclamationmark.triangle"
                modifiers={[listRowBackground("clear")]}
              />
            </Section>
            <Section>
              <Button
                systemImage="arrow.clockwise"
                label={t("Try again")}
                onPress={library.refresh}
              />
            </Section>
          </>
        ) : groups.length === 0 ? (
          <Section>
            <ContentUnavailableView
              title={t("No files yet")}
              systemImage="photo.on.rectangle"
              description={t("Images and files from chats with {name} show up here.", {
                name: botName,
              })}
              modifiers={[listRowBackground("clear")]}
            />
          </Section>
        ) : (
          groups.map((group) => {
            const groupImages = group.items.filter((item) => item.kind === "image");
            const groupFiles = group.items.filter((item) => item.kind === "file");
            return (
              <Section key={group.key} title={groupLabel(group.key)}>
                {groupImages.length > 0 ? (
                  <PhotoGrid
                    items={groupImages}
                    urlFor={(item) => urlByKey.get(botLibraryItemKey(item)) ?? null}
                    onOpen={openImage}
                  />
                ) : null}
                {groupFiles.map((item) => (
                  <FileRow
                    key={botLibraryItemKey(item)}
                    item={item}
                    detail={`${formatBotLibrarySize(item.sizeBytes)} · ${
                      item.author === "person" ? t("You") : botName
                    }`}
                    time={formatDate(
                      new Date(item.createdAt),
                      botLibraryTimeFormat(group.key, item.createdAt, now),
                    )}
                    accessibility={t("Show {name} in chat", { name: item.name })}
                    disabled={openMessage === null}
                    onPress={() => showInChat(item)}
                  />
                ))}
              </Section>
            );
          })
        )}
        {library.moreFailed ? (
          <Section>
            <Button
              systemImage="arrow.clockwise"
              label={t("Try again")}
              onPress={library.refresh}
            />
          </Section>
        ) : library.loadingMore || library.nextCursor !== null ? (
          // Reaching the end of the list asks for the next page, like scrolling Photos.
          <Section>
            <HStack modifiers={[onAppear(library.showMore)]}>
              <Spacer />
              <ProgressView />
              <Spacer />
            </HStack>
          </Section>
        ) : null}
      </DetailsFormHost>
      <ImageViewing
        images={viewerImages.map((image) => ({ uri: image.uri }))}
        imageIndex={Math.max(0, viewerIndex)}
        visible={viewerIndex >= 0}
        onRequestClose={() => setViewerKey(null)}
        swipeToCloseEnabled
        doubleTapToZoomEnabled
      />
    </>
  );
}

/** Square thumbnails in rows of three, edge to edge in their section like Photos in Messages. */
function PhotoGrid(props: {
  readonly items: ReadonlyArray<BotLibraryItem>;
  readonly urlFor: (item: BotLibraryItem) => string | null;
  readonly onOpen: (item: BotLibraryItem) => void;
}) {
  const rows: Array<ReadonlyArray<BotLibraryItem>> = [];
  for (let index = 0; index < props.items.length; index += GRID_COLUMNS) {
    rows.push(props.items.slice(index, index + GRID_COLUMNS));
  }
  return (
    <Grid
      horizontalSpacing={GRID_SPACING}
      verticalSpacing={GRID_SPACING}
      modifiers={[
        listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
        listRowBackground("clear"),
      ]}
    >
      {rows.map((row) => (
        <Grid.Row key={row.map(botLibraryItemKey).join(" ")}>
          {Array.from({ length: GRID_COLUMNS }, (_, column) => {
            const item = row[column];
            // Empty cells keep a short last row's thumbnails the same size as the rest.
            return item ? (
              <PhotoCell
                key={botLibraryItemKey(item)}
                name={item.name}
                uri={props.urlFor(item)}
                onPress={() => props.onOpen(item)}
              />
            ) : (
              <Rectangle
                key={`empty-${column}`}
                modifiers={[aspectRatio({ ratio: 1, contentMode: "fit" }), hidden()]}
              />
            );
          })}
        </Grid.Row>
      ))}
    </Grid>
  );
}

function PhotoCell(props: {
  readonly name: string;
  readonly uri: string | null;
  readonly onPress: () => void;
}) {
  // The tap belongs to the SwiftUI cell: a hosted React Native pressable inside
  // a SwiftUI grid never receives touches.
  return (
    <ZStack
      modifiers={[
        aspectRatio({ ratio: 1, contentMode: "fit" }),
        accessibilityLabel(props.name),
        ...(props.uri ? [onTapGesture(props.onPress)] : []),
      ]}
    >
      <RNHostView>
        <View
          style={{
            flex: 1,
            borderRadius: 4,
            overflow: "hidden",
            backgroundColor: THUMBNAIL_PLACEHOLDER,
          }}
        >
          {props.uri ? (
            <NativeImage source={{ uri: props.uri }} style={{ flex: 1 }} resizeMode="cover" />
          ) : null}
        </View>
      </RNHostView>
    </ZStack>
  );
}

function FileRow(props: {
  readonly item: BotLibraryItem;
  readonly detail: string;
  readonly time: string;
  readonly accessibility: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Button
      onPress={props.onPress}
      modifiers={[accessibilityLabel(props.accessibility), disabled(props.disabled)]}
    >
      <HStack spacing={12}>
        <Image
          systemName={fileSymbol(props.item.mimeType)}
          size={22}
          color="secondary"
          modifiers={[frame({ width: 28 })]}
        />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[foregroundStyle("primary"), lineLimit(1), truncationMode("middle")]}>
            {props.item.name}
          </Text>
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle("secondary"),
              lineLimit(1),
            ]}
          >
            {props.detail}
          </Text>
        </VStack>
        <Spacer />
        <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle("secondary")]}>
          {props.time}
        </Text>
      </HStack>
    </Button>
  );
}
