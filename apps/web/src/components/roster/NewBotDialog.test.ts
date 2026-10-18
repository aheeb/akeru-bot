// @effect-diagnostics nodeBuiltinImport:off - These guards inspect the dialog source.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

describe("NewBotDialog", () => {
  const source = NodeFS.readFileSync(new URL("./NewBotDialog.tsx", import.meta.url), "utf8");

  it("identifies the name as required and explains why creation is unavailable", () => {
    expect(source).toContain("required");
    expect(source).toContain('aria-describedby="new-bot-name-help"');
    expect(source).toContain("Enter a name to create this bot.");
  });

  it("waits for the person to leave the name field before showing the error", () => {
    expect(source).toContain("nameTouched && trimmedName.length === 0");
    expect(source).toContain("onBlur={() => setNameTouched(true)}");
  });

  it("makes the disabled create action visibly distinct through the shared primary button", () => {
    const button = NodeFS.readFileSync(new URL("../ui/button.tsx", import.meta.url), "utf8");
    expect(button).toContain(
      "disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
    );
    expect(source).not.toContain("disabled:bg-muted");
  });

  it("warns when no provider can run the new bot's default model", () => {
    expect(source).toContain("useBotEngineAvailability(null)");
    expect(source).toContain("<ProviderUnavailableNotice");
  });
});
