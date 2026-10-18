import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { requestDetailsPanelOpen, useDetailsPanelOpenRequests } from "./detailsPanelOpen";

const opened = { desktop: vi.fn(), mobile: vi.fn() };
let narrow = false;
let root: Root;

function Panel() {
  useDetailsPanelOpenRequests(opened);
  return null;
}

const listeners = { addEventListener() {}, removeEventListener() {} };
// The panel renders nothing, so the DOM only needs a document and a container.
class TestNode {
  readonly nodeName = "DIV";
  readonly tagName = "DIV";
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly addEventListener = listeners.addEventListener;
  readonly removeEventListener = listeners.removeEventListener;
  constructor(
    readonly nodeType = 1,
    readonly ownerDocument: TestNode | null = null,
  ) {}
}
const testDocument = new TestNode(9);

beforeEach(() => {
  opened.desktop.mockClear();
  opened.mobile.mockClear();
  narrow = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("document", testDocument);
  vi.stubGlobal("window", {
    ...listeners,
    document: testDocument,
    HTMLIFrameElement: TestNode,
    matchMedia: () => ({ matches: narrow }),
  });
  root = createRoot(new TestNode(1, testDocument) as never);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("details panel open requests", () => {
  it("ignores requests made before the panel mounted", async () => {
    requestDetailsPanelOpen();
    await act(async () => root.render(<Panel />));

    expect(opened.desktop).not.toHaveBeenCalled();
    expect(opened.mobile).not.toHaveBeenCalled();
  });

  it("opens the desktop aside on a wide window and the sheet on a narrow one", async () => {
    await act(async () => root.render(<Panel />));

    await act(async () => requestDetailsPanelOpen());
    expect(opened.desktop).toHaveBeenCalledWith(true);
    expect(opened.mobile).not.toHaveBeenCalled();

    narrow = true;
    await act(async () => requestDetailsPanelOpen());
    expect(opened.mobile).toHaveBeenCalledWith(true);
    expect(opened.desktop).toHaveBeenCalledTimes(1);
  });
});
