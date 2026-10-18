import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@akeru/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const discardCapturedScreen = vi.hoisted(() => vi.fn());
vi.mock("./nativeFeedback", () => ({ discardCapturedScreen }));

import { hideFeedbackBanner, showFeedbackBanner } from "./feedbackBannerStore";

const capture = { uri: "file:///caches/t3-feedback/screen-1.jpg", width: 1, height: 2 };

afterEach(() => {
  hideFeedbackBanner(undefined, { keepCapture: true });
  discardCapturedScreen.mockClear();
});

describe("feedback banner captures", () => {
  it("deletes an unused screenshot capture when its banner hides", () => {
    showFeedbackBanner({ kind: "screenshot", capture, screen: "Home" });
    hideFeedbackBanner();
    expect(discardCapturedScreen).toHaveBeenCalledWith(capture.uri);
  });

  it("keeps the capture the feedback sheet takes over", () => {
    showFeedbackBanner({ kind: "screenshot", capture, screen: "Home" });
    hideFeedbackBanner(undefined, { keepCapture: true });
    expect(discardCapturedScreen).not.toHaveBeenCalled();
  });

  it("deletes the capture when another banner replaces it", () => {
    showFeedbackBanner({ kind: "screenshot", capture, screen: "Home" });
    showFeedbackBanner({
      kind: "sent",
      projectTitle: "Akeru",
      environmentId: EnvironmentId.make("environment-1"),
      projectId: ProjectId.make("project-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("message-1"),
    });
    expect(discardCapturedScreen).toHaveBeenCalledWith(capture.uri);
  });
});
