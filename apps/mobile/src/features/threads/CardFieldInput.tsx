import type { ChatCardField } from "@akeru/contracts";
import { type Ref, useState } from "react";
import type { TextInput as RNTextInput } from "react-native";

import { AppTextInput as TextInput } from "../../components/AppText";
import { cn } from "../../lib/cn";

const ADDRESS_FIELD = /^(?:to|cc|bcc)$/i;

/**
 * A card field edited right in the chat: no box around it, it reads as plain
 * text until tapped. Multiline fields grow with their text instead of
 * scrolling inside the card. `compact` matches the card's short "To …" lines.
 */
export function CardFieldInput(props: {
  readonly field: ChatCardField;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly secure?: boolean;
  readonly editable?: boolean;
  readonly muted?: boolean;
  readonly compact?: boolean;
  readonly ref?: Ref<RNTextInput>;
  readonly onChange: (text: string) => void;
  readonly onSubmitEditing?: () => void;
}) {
  const { field } = props;
  const address = ADDRESS_FIELD.test(field.id);
  const plain = props.secure === true || address;
  // Fabric multiline inputs measure once; tracking the content height keeps the row growing.
  const [height, setHeight] = useState<number | null>(null);
  return (
    <TextInput
      ref={props.ref}
      accessibilityLabel={field.label}
      value={props.value}
      placeholder={props.placeholder}
      onChangeText={props.onChange}
      editable={props.editable ?? true}
      multiline={field.multiline === true}
      scrollEnabled={false}
      secureTextEntry={props.secure === true}
      keyboardType={address ? "email-address" : "default"}
      textContentType={props.secure ? "password" : address ? "emailAddress" : "none"}
      autoCapitalize={plain ? "none" : "sentences"}
      autoCorrect={!plain}
      autoComplete="off"
      submitBehavior={field.multiline ? "newline" : "blurAndSubmit"}
      onSubmitEditing={props.onSubmitEditing}
      onContentSizeChange={
        field.multiline
          ? (event) => setHeight(Math.ceil(event.nativeEvent.contentSize.height))
          : undefined
      }
      className={cn(
        "min-h-0 min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-0",
        props.compact ? "text-[14px]" : "text-[15px]",
        field.multiline && "leading-[21px]",
        props.muted && "text-foreground-muted",
      )}
      style={field.multiline && height !== null ? { height } : undefined}
    />
  );
}
