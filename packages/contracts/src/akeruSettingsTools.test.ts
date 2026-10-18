import { describe, expect, it } from "vite-plus/test";

import { AKERU_SETTINGS_TOOL_IDS, akeruSettingsToolApprovalClass } from "./akeruSettingsTools.ts";
import {
  AKERU_TOOL_CATALOG,
  akeruToolApprovalForInput,
  akeruToolRequiresApproval,
  decodeAkeruToolInput,
} from "./akeruTools.ts";

const tool = (id: (typeof AKERU_SETTINGS_TOOL_IDS)[number]) => {
  const definition = AKERU_TOOL_CATALOG.find((entry) => entry.id === id);
  if (!definition) throw new Error(`${id} is not in the catalog`);
  return definition;
};
const needsApproval = (id: (typeof AKERU_SETTINGS_TOOL_IDS)[number], input: unknown) =>
  akeruToolRequiresApproval(tool(id), { trustsUserComputer: true, workspaceType: "none" }, input);

describe("Akeru settings tools", () => {
  it("are all in the catalog", () => {
    for (const id of AKERU_SETTINGS_TOOL_IDS) expect(tool(id).capability).toBe("bot-workspace");
  });

  it("classify approval by action", () => {
    const cases: ReadonlyArray<
      readonly [(typeof AKERU_SETTINGS_TOOL_IDS)[number], unknown, string]
    > = [
      ["ManageBots", { action: "list" }, "none"],
      ["ManageBots", { action: "create", name: "Scout" }, "none"],
      ["ManageBots", { action: "create", name: "Scout", runtimeMode: "full-access" }, "production"],
      ["ManageBots", { action: "update", name: "Nova", personalityTone: 10 }, "none"],
      ["ManageBots", { action: "update", sandbox: "local" }, "none"],
      ["ManageBots", { action: "update", sandbox: "e2b" }, "production"],
      ["ManageBots", { action: "update", engine: { provider: "codex", model: "m" } }, "production"],
      ["ManageBots", { action: "update", disabledMcpServerIds: [] }, "production"],
      ["ManageBots", { action: "update", proactivity: "on" }, "production"],
      ["ManageBots", { action: "update", proactivity: "off" }, "none"],
      ["ManageBots", { action: "update", proactivity: "light" }, "none"],
      ["ManageBots", { action: "archive", botId: "b" }, "production"],
      ["ManageBots", { action: "restore", botId: "b" }, "none"],
      ["ManageBots", { action: "delete", botId: "b" }, "delete"],
      ["ManageGroups", { action: "add-member" }, "none"],
      ["ManageGroups", { action: "delete" }, "delete"],
      ["ManageRoutines", { action: "pause" }, "none"],
      ["ManageRoutines", { action: "run-now" }, "production"],
      ["ManageChannels", { action: "attach" }, "production"],
      ["ManageChannels", { action: "detach" }, "none"],
      ["ManageChannels", { action: "disconnect" }, "delete"],
      ["ConnectApp", { app: "gmail" }, "none"],
      ["ManageSettings", { action: "voice" }, "none"],
      ["ManageSettings", { action: "image-generation" }, "production"],
      ["ManageSettings", { action: "memory" }, "production"],
      ["ManageChat", { action: "archive" }, "none"],
    ];
    for (const [id, input, expected] of cases) {
      expect(akeruSettingsToolApprovalClass(id, input), `${id} ${JSON.stringify(input)}`).toBe(
        expected,
      );
      expect(akeruToolApprovalForInput(tool(id), input)).toBe(expected);
      expect(needsApproval(id, input)).toBe(expected !== "none");
    }
  });

  it("decode each action exactly", () => {
    expect(decodeAkeruToolInput("ManageChat", { action: "pin" })).toEqual({ action: "pin" });
    expect(() => decodeAkeruToolInput("ManageBots", { action: "delete" })).toThrow();
    expect(() =>
      decodeAkeruToolInput("ManageSettings", { action: "agent-browser-access", enabled: true }),
    ).toThrow();
  });
});
