import type { NotificationResponse } from "expo-notifications";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

import {
  extractAgentNotificationDeepLink,
  extractNotificationApprovalAnswer,
  extractNotificationQuickReply,
  routeAgentNotificationResponseOnce,
} from "./notificationPayload";

function responseWithData(data: Record<string, unknown>, identifier = "notification-1") {
  return {
    notification: {
      request: {
        identifier,
        content: {
          data,
        },
      },
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("consumeLastAgentNotificationResponse", () => {
  it("reports which initial-response operation failed", async () => {
    const cause = new Error("notification lookup unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await consumeLastAgentNotificationResponse({
      getLastResponse: () => Promise.reject(cause),
      clearLastResponse: () => Promise.resolve(),
      handleResponse: vi.fn(),
    });

    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        _tag: "NotificationNavigationError",
        operation: "read",
      }),
    );
  });

  it("routes a response before reporting a clear failure", async () => {
    const cause = new Error("notification clear unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseWithData({}, "notification-clear") as NotificationResponse;
    const handleResponse = vi.fn();

    await consumeLastAgentNotificationResponse({
      getLastResponse: () => Promise.resolve(response),
      clearLastResponse: () => Promise.reject(cause),
      handleResponse,
    });

    expect(handleResponse).toHaveBeenCalledWith(response);
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        _tag: "NotificationNavigationError",
        operation: "clear",
        notificationId: "notification-clear",
      }),
    );
  });

  it("reports routing failures before clearing the response", async () => {
    const cause = new Error("notification routing unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseWithData({}, "notification-route") as NotificationResponse;
    const clearLastResponse = vi.fn(() => Promise.resolve());

    await consumeLastAgentNotificationResponse({
      getLastResponse: () => Promise.resolve(response),
      clearLastResponse,
      handleResponse: () => {
        throw cause;
      },
    });

    expect(clearLastResponse).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        _tag: "NotificationNavigationError",
        operation: "route",
        notificationId: "notification-route",
      }),
    );
  });
});

describe("extractAgentNotificationDeepLink", () => {
  it("uses explicit deep links from APNs payload data", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/threads/env/thread",
          environmentId: "ignored",
          threadId: "ignored",
        }),
      ),
    ).toBe("/threads/env/thread");
  });

  it("normalizes explicit thread deep links from APNs payload data", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/threads/env%201/thread%2F2",
        }),
      ),
    ).toBe("/threads/env%201/thread%2F2");
  });

  it("falls back to the thread route from environment and thread ids", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          environmentId: "env 1",
          threadId: "thread/2",
        }),
      ),
    ).toBe("/threads/env%201/thread%2F2");
  });

  it("falls back to ids when explicit deep link is not an agent thread route", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/",
          environmentId: "env",
          threadId: "thread",
        }),
      ),
    ).toBe("/threads/env/thread");
  });

  it("ignores malformed or external links", () => {
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "https://example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/settings" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "//example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/threads/env/thread?x=1" })),
    ).toBeNull();
    expect(extractAgentNotificationDeepLink({})).toBeNull();
  });
});

describe("routeAgentNotificationResponseOnce", () => {
  it("does not navigate twice when the initial and listener responses refer to one notification", () => {
    const handledResponseIds = new Set<string>();
    const navigations: Array<string> = [];
    const response = responseWithData({
      environmentId: "env",
      threadId: "thread",
    });

    routeAgentNotificationResponseOnce({
      handledResponseIds,
      response,
      navigate: (deepLink) => navigations.push(deepLink),
    });
    routeAgentNotificationResponseOnce({
      handledResponseIds,
      response,
      navigate: (deepLink) => navigations.push(deepLink),
    });

    expect(navigations).toEqual(["/threads/env/thread"]);
  });
});

describe("notification quick reply", () => {
  const reply = (actionIdentifier: string, userText?: string) => ({
    ...responseWithData({ environmentId: "env-1", threadId: "thread-1" }, "reply-1"),
    actionIdentifier,
    ...(userText === undefined ? {} : { userText }),
  });

  it("reads the typed reply and the chat it answers", () => {
    expect(extractNotificationQuickReply(reply("reply", "  On my way  "))).toEqual({
      notificationId: "reply-1",
      environmentId: "env-1",
      threadId: "thread-1",
      text: "On my way",
    });
    expect(extractNotificationQuickReply(reply("reply", "   "))).toBeNull();
    expect(
      extractNotificationQuickReply(reply("expo.modules.notifications.actions.DEFAULT")),
    ).toBeNull();
  });

  it("sends a quick reply instead of opening the chat, once", () => {
    const navigate = vi.fn();
    const sendQuickReply = vi.fn();
    const handledResponseIds = new Set<string>();
    const response = reply("reply", "Thanks!");
    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate, sendQuickReply });
    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate, sendQuickReply });
    expect(navigate).not.toHaveBeenCalled();
    expect(sendQuickReply).toHaveBeenCalledTimes(1);
    expect(sendQuickReply).toHaveBeenCalledWith({
      notificationId: "reply-1",
      environmentId: "env-1",
      threadId: "thread-1",
      text: "Thanks!",
    });
  });
});

describe("notification approval answers", () => {
  const answer = (actionIdentifier: string, data: Record<string, unknown>) => ({
    ...responseWithData(data, "approval-1"),
    actionIdentifier,
  });
  const data = { environmentId: "env-1", threadId: "thread-1", requestId: "request-1" };

  it("reads Approve and Deny with the request they answer", () => {
    expect(extractNotificationApprovalAnswer(answer("approve", data))).toEqual({
      notificationId: "approval-1",
      environmentId: "env-1",
      threadId: "thread-1",
      requestId: "request-1",
      decision: "accept",
    });
    expect(extractNotificationApprovalAnswer(answer("deny", data))?.decision).toBe("decline");
    expect(
      extractNotificationApprovalAnswer(
        answer("approve", { environmentId: "env-1", threadId: "thread-1" }),
      ),
    ).toBeNull();
  });

  it("answers without opening the chat", () => {
    const navigate = vi.fn();
    const answerApproval = vi.fn();
    routeAgentNotificationResponseOnce({
      handledResponseIds: new Set(),
      response: answer("deny", data),
      navigate,
      answerApproval,
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(answerApproval).toHaveBeenCalledWith(expect.objectContaining({ decision: "decline" }));
  });
});
