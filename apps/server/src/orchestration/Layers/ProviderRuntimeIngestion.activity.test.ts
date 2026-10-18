import {
  EventId,
  ProviderDriverKind,
  RuntimeTaskId,
  ThreadId,
  type ProviderRuntimeEvent,
} from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { runtimeEventToActivities } from "./ProviderRuntimeIngestion.ts";

const base = {
  provider: ProviderDriverKind.make("codex"),
  createdAt: "2026-08-06T00:00:00.000Z",
  threadId: ThreadId.make("thread-1"),
};

describe("runtimeEventToActivities task progress", () => {
  it("persists usage independently from replaceable activity", () => {
    const taskId = RuntimeTaskId.make("agent-1");
    const usageOnly = {
      ...base,
      type: "task.progress",
      eventId: EventId.make("evt-usage"),
      payload: {
        taskId,
        description: "Agent one",
        typedUsage: { totalTokens: 73_700_000 },
      },
    } satisfies ProviderRuntimeEvent;
    const command = {
      ...base,
      type: "task.progress",
      eventId: EventId.make("evt-command"),
      payload: {
        taskId,
        description: "Agent one",
        summary: "Running tests",
        lastToolName: "exec_command",
      },
    } satisfies ProviderRuntimeEvent;

    const usageActivities = runtimeEventToActivities(usageOnly);
    const commandActivities = runtimeEventToActivities(command);

    expect(usageActivities.map((activity) => activity.id)).toEqual(["task-usage:thread-1:agent-1"]);
    expect(commandActivities.map((activity) => activity.id)).toEqual([
      "task-progress:thread-1:agent-1",
    ]);
    const usagePayload = usageActivities[0]?.payload as Record<string, unknown> | undefined;
    expect(usagePayload?.typedUsage).toEqual({ totalTokens: 73_700_000 });
    expect(usagePayload?.usageSnapshot).toBe(true);
  });

  it("splits combined progress and usage into their independent snapshots", () => {
    const event = {
      ...base,
      type: "task.progress",
      eventId: EventId.make("evt-combined"),
      payload: {
        taskId: RuntimeTaskId.make("agent-2"),
        description: "Agent two",
        summary: "Inspecting the panel",
        typedUsage: { totalTokens: 4_200, toolUses: 7 },
        status: "running",
      },
    } satisfies ProviderRuntimeEvent;

    const activities = runtimeEventToActivities(event);
    const progressPayload = activities[0]?.payload as Record<string, unknown>;
    const usagePayload = activities[1]?.payload as Record<string, unknown>;

    expect(activities.map((activity) => activity.id)).toEqual([
      "task-progress:thread-1:agent-2",
      "task-usage:thread-1:agent-2",
    ]);
    expect(progressPayload.summary).toBe("Inspecting the panel");
    expect(progressPayload.status).toBe("running");
    expect(progressPayload).not.toHaveProperty("typedUsage");
    expect(usagePayload.typedUsage).toEqual({ totalTokens: 4_200, toolUses: 7 });
    expect(usagePayload.usageSnapshot).toBe(true);
    expect(usagePayload).not.toHaveProperty("status");
  });
});
describe("runtimeEventToActivities tool streaming persistence", () => {
  const accumulatedStdout = [
    "first line of output",
    ...Array.from({ length: 500 }, (_, index) => `Capturing frame ${index}/9028`),
  ].join("\n");
  const streamingData = {
    toolCallId: "tool-call-1",
    kind: "execute",
    command: "blender --render",
    rawOutput: { stdout: accumulatedStdout },
    content: [{ type: "content", content: { type: "text", text: accumulatedStdout } }],
  };

  it("persists tool.updated with the wire projection of data, not the accumulated stream", () => {
    const event = {
      ...base,
      type: "item.updated",
      eventId: EventId.make("evt-tool-streaming-updated"),
      payload: {
        itemType: "command_execution",
        status: "inProgress",
        title: "Render",
        detail: accumulatedStdout,
        data: streamingData,
      },
    } satisfies ProviderRuntimeEvent;

    const activities = runtimeEventToActivities(event);

    expect(activities).toHaveLength(1);
    const payload = activities[0]?.payload as Record<string, unknown>;
    const data = payload.data as Record<string, unknown>;
    expect(payload.status).toBe("inProgress");
    expect(data.toolCallId).toBe("tool-call-1");
    expect(data.command).toBe("blender --render");
    expect(data.rawOutput).toEqual({ content: "first line of output" });
    expect(data.content).toBeUndefined();
    expect(JSON.stringify(data).length).toBeLessThan(1_000);
  });

  it("persists the full terminal payload on tool.completed", () => {
    const event = {
      ...base,
      type: "item.completed",
      eventId: EventId.make("evt-tool-streaming-completed"),
      payload: {
        itemType: "command_execution",
        status: "completed",
        title: "Render",
        data: streamingData,
      },
    } satisfies ProviderRuntimeEvent;

    const activities = runtimeEventToActivities(event);

    expect(activities).toHaveLength(1);
    const payload = activities[0]?.payload as Record<string, unknown>;
    expect(payload.data).toEqual(streamingData);
  });
});

describe("runtimeEventToActivities model.rerouted", () => {
  it("projects a provider-reported reroute as a model.rerouted activity", () => {
    const event = {
      ...base,
      type: "model.rerouted",
      eventId: EventId.make("evt-rerouted"),
      payload: {
        fromModel: "gpt-5.6-sol",
        toModel: "gpt-5.6-astra",
        reason: "The requested model is unavailable on this plan.",
      },
    } satisfies ProviderRuntimeEvent;

    const activities = runtimeEventToActivities(event);

    expect(activities).toHaveLength(1);
    const activity = activities[0];
    expect(activity?.kind).toBe("model.rerouted");
    expect(activity?.tone).toBe("info");
    expect(activity?.summary).toBe("Model rerouted from gpt-5.6-sol to gpt-5.6-astra");
    const payload = activity?.payload as Record<string, unknown>;
    expect(payload.fromModel).toBe("gpt-5.6-sol");
    expect(payload.toModel).toBe("gpt-5.6-astra");
    expect(payload.reason).toBe("The requested model is unavailable on this plan.");
  });
});

describe("runtimeEventToActivities web search", () => {
  const webSearchItem = (
    type: "item.started" | "item.completed",
    data: unknown,
    status: "inProgress" | "completed" | "failed" = "completed",
  ) =>
    ({
      ...base,
      provider: ProviderDriverKind.make("claudeAgent"),
      type,
      eventId: EventId.make(`evt-${type}`),
      payload: { itemType: "dynamic_tool_call", status, title: "WebSearch", data },
    }) satisfies ProviderRuntimeEvent;

  it("shows a finished search as a plain web search row with the query and sites", () => {
    const [started] = runtimeEventToActivities(
      webSearchItem("item.started", { args: { query: "zurich weather" } }, "inProgress"),
    );
    const [completed] = runtimeEventToActivities(
      webSearchItem("item.completed", {
        result: {
          query: "zurich weather",
          sources: [
            { url: "https://www.meteoswiss.admin.ch/today", title: "Today" },
            { url: "https://www.meteoswiss.admin.ch/week" },
            { url: "https://weather.com/zurich" },
          ],
        },
      }),
    );

    expect(started?.summary).toBe("WebSearch started");
    expect(started?.payload).toMatchObject({ itemType: "web_search" });
    expect(completed?.summary).toBe("Searched the web for “zurich weather”");
    expect(completed?.payload).toMatchObject({
      itemType: "web_search",
      detail: "meteoswiss.admin.ch, weather.com",
    });
  });

  it("does not claim a search ran when it was unavailable or failed", () => {
    const [unavailable] = runtimeEventToActivities(
      webSearchItem("item.completed", { result: { status: "unavailable", query: "news" } }),
    );
    const [failed] = runtimeEventToActivities(
      webSearchItem("item.completed", { result: "Web search failed." }, "failed"),
    );
    const [noQuery] = runtimeEventToActivities(webSearchItem("item.completed", { result: {} }));

    expect(unavailable?.summary).toBe("Web search unavailable");
    expect(failed?.summary).toBe("Web search failed");
    expect(noQuery?.summary).toBe("Searched the web");
  });
});
