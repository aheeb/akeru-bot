import type { ChatCardField } from "@akeru/contracts";
import { CheckIcon } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import {
  CardActionBar,
  CardChoiceRow,
  CardFieldInput,
  CardStatus,
  cardKeyLabel,
} from "./ChatCardChrome";

const noop = () => {};

function field(overrides: Partial<ChatCardField> = {}): ChatCardField {
  return { id: "subject", label: "Subject", value: "Lunch", ...overrides } as ChatCardField;
}

describe("ChatCardChrome", () => {
  it("labels key-value lines without a trailing colon", () => {
    expect(cardKeyLabel("To")).toBe("To");
    expect(cardKeyLabel("To:")).toBe("To");
    expect(cardKeyLabel("收件人：")).toBe("收件人");
  });

  it("leads with one solid pill, then plain words, then a trailing Edit", () => {
    const markup = renderToStaticMarkup(
      <CardActionBar
        actions={[
          { key: "send", label: "Send", role: "primary", pending: false, disabled: false },
          { key: "discard", label: "Discard", role: "secondary", pending: false, disabled: false },
          {
            key: "open",
            label: "Open",
            role: "secondary",
            pending: false,
            disabled: false,
            link: true,
          },
        ]}
        edit={{ label: "Edit", onPress: noop }}
      />,
    );
    expect(markup.indexOf("Send")).toBeLessThan(markup.indexOf("Discard"));
    expect(markup.indexOf("Discard")).toBeLessThan(markup.indexOf("Edit"));
    expect(markup.match(/bg-foreground/g)).toHaveLength(1);
    expect(markup).toContain("text-background");
    expect(markup).not.toContain("chat-accent");
    expect(markup).toContain("lucide-arrow-up-right");
    expect(markup).toContain("lucide-pencil");
  });

  it("names a pending action while its spinner stands in for the label", () => {
    const markup = renderToStaticMarkup(
      <CardActionBar
        actions={[{ key: "send", label: "Send", role: "primary", pending: true, disabled: true }]}
      />,
    );
    expect(markup).toContain('aria-label="Send"');
    expect(markup).toContain('aria-busy="true"');
  });

  it("edits fields in place as borderless inputs, masking secrets", () => {
    const plain = renderToStaticMarkup(
      <CardFieldInput id="f" field={field()} value="Lunch" onChange={noop} />,
    );
    expect(plain).toContain('type="text"');
    expect(plain).toContain('aria-label="Subject"');
    expect(plain).not.toContain("border");

    const body = renderToStaticMarkup(
      <CardFieldInput id="b" field={field({ multiline: true })} value="Hi" onChange={noop} />,
    );
    expect(body).toContain("<textarea");
    expect(body).toContain("field-sizing-content");

    const secret = renderToStaticMarkup(
      <CardFieldInput id="s" field={field({ secret: true })} value="" secure onChange={noop} />,
    );
    expect(secret).toContain('type="password"');
    expect(secret).toContain('autoComplete="off"');
    expect(secret).toContain('spellCheck="false"');
  });

  it("freezes an answered choice on the picked option, ringed in the text color", () => {
    const markup = renderToStaticMarkup(
      <CardChoiceRow
        label="Thursday"
        destructive={false}
        answered
        selected
        pending={false}
        disabled
        onPress={noop}
      />,
    );
    expect(markup).not.toContain("<button");
    expect(markup).toContain('aria-checked="true"');
    expect(markup).toContain("border-[5px] border-foreground");
    expect(markup).not.toContain("chat-accent");
  });

  it("states the answer under the sheet with its time", () => {
    const markup = renderToStaticMarkup(
      <CardStatus
        icon={CheckIcon}
        tone="muted"
        label="Sent"
        respondedAt="2026-10-17T09:41:00.000Z"
        time="9:41"
      />,
    );
    expect(markup).toContain("Sent");
    expect(markup).toContain('dateTime="2026-10-17T09:41:00.000Z"');
    expect(markup).not.toContain("<button");
  });
});
