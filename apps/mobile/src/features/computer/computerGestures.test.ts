import { describe, expect, it } from "vite-plus/test";

import {
  COMPUTER_MAX_ZOOM,
  COMPUTER_SCROLL_STEP_PX,
  IDENTITY_COMPUTER_ZOOM,
  clampComputerZoom,
  computerDragStartAction,
  computerScrollAction,
  computerScrollSteps,
  computerTapAction,
  computerViewToFrame,
  fitComputerFrame,
  panComputerZoom,
  pinchComputerZoom,
} from "./computerGestures";

// A 1280x800 desktop on a 400x500 phone viewport fits 400x250, centered at top 125.
const frame = { width: 1280, height: 800 };
const viewport = { width: 400, height: 500 };

describe("fitComputerFrame", () => {
  it("fits the frame inside the viewport and centers it", () => {
    expect(fitComputerFrame(frame, viewport)).toEqual({
      left: 0,
      top: 125,
      width: 400,
      height: 250,
    });
    expect(fitComputerFrame({ width: 800, height: 1280 }, viewport)).toEqual({
      left: 43.75,
      top: 0,
      width: 312.5,
      height: 500,
    });
  });

  it("has no fit before layout", () => {
    expect(fitComputerFrame(frame, { width: 0, height: 0 })).toBeNull();
  });
});

describe("computerViewToFrame", () => {
  const at = (x: number, y: number, zoom = IDENTITY_COMPUTER_ZOOM) =>
    computerViewToFrame({ frame, viewport, zoom, point: { x, y } });

  it("scales a touch on the fitted frame to frame pixels", () => {
    expect(at(0, 125)).toEqual({ x: 0, y: 0 });
    expect(at(200, 250)).toEqual({ x: 640, y: 400 });
    expect(at(100, 187.5)).toEqual({ x: 320, y: 200 });
  });

  it("keeps the far edges inside the frame", () => {
    expect(at(400, 375)).toEqual({ x: 1279, y: 799 });
  });

  it("ignores touches in the letterbox around the frame", () => {
    expect(at(200, 100)).toBeNull();
    expect(at(200, 400)).toBeNull();
  });

  it("undoes the zoom transform", () => {
    const zoom = { scale: 2, translateX: 0, translateY: 0 };
    // The center stays the center at any scale.
    expect(at(200, 250, zoom)).toEqual({ x: 640, y: 400 });
    // 100 points left of center is 50 fitted points, or 160 frame pixels, at 2x.
    expect(at(100, 250, zoom)).toEqual({ x: 480, y: 400 });
    // Panned right by 100, the frame point under x=300 is the old center.
    expect(at(300, 250, { scale: 2, translateX: 100, translateY: 0 })).toEqual({
      x: 640,
      y: 400,
    });
  });
});

describe("zoom", () => {
  it("clamps scale and keeps a zoomed frame covering the viewport", () => {
    expect(
      clampComputerZoom({ scale: 0.5, translateX: 50, translateY: 50 }, frame, viewport),
    ).toEqual(IDENTITY_COMPUTER_ZOOM);
    expect(
      clampComputerZoom({ scale: 10, translateX: 0, translateY: 0 }, frame, viewport).scale,
    ).toBe(COMPUTER_MAX_ZOOM);
    // At 2x the frame is 800x500: 200 of slack each way horizontally, none vertically.
    expect(
      clampComputerZoom({ scale: 2, translateX: 500, translateY: -90 }, frame, viewport),
    ).toEqual({ scale: 2, translateX: 200, translateY: 0 });
  });

  it("keeps the pinched point under the fingers", () => {
    const zoom = pinchComputerZoom({
      frame,
      viewport,
      start: IDENTITY_COMPUTER_ZOOM,
      startFocal: { x: 100, y: 250 },
      focal: { x: 100, y: 250 },
      scale: 2,
    });
    expect(zoom).toEqual({ scale: 2, translateX: 100, translateY: 0 });
    expect(computerViewToFrame({ frame, viewport, zoom, point: { x: 100, y: 250 } })).toEqual(
      computerViewToFrame({
        frame,
        viewport,
        zoom: IDENTITY_COMPUTER_ZOOM,
        point: { x: 100, y: 250 },
      }),
    );
  });

  it("pans a zoomed frame within its edges", () => {
    const start = { scale: 2, translateX: 0, translateY: 0 };
    expect(
      panComputerZoom({ frame, viewport, start, translationX: -150, translationY: 40 }),
    ).toEqual({ scale: 2, translateX: -150, translateY: 0 });
    expect(
      panComputerZoom({ frame, viewport, start, translationX: 900, translationY: 0 }).translateX,
    ).toBe(200);
  });
});

describe("gesture input", () => {
  const geometry = { frame, viewport, zoom: IDENTITY_COMPUTER_ZOOM };

  it("turns a tap into a left click at the frame pixel", () => {
    expect(computerTapAction({ ...geometry, point: { x: 200, y: 250 } })).toEqual({
      _tag: "click",
      x: 640,
      y: 400,
      button: "left",
    });
    expect(computerTapAction({ ...geometry, point: { x: 200, y: 50 } })).toBeNull();
  });

  it("moves the pointer to where a drag starts", () => {
    expect(computerDragStartAction({ ...geometry, point: { x: 100, y: 187.5 } })).toEqual({
      _tag: "move",
      x: 320,
      y: 200,
    });
  });

  it("measures drag distance in frame pixels, dragging up to scroll down", () => {
    // One view point is 3.2 frame pixels at this fit.
    const oneStep = COMPUTER_SCROLL_STEP_PX / 3.2;
    expect(computerScrollSteps({ ...geometry, translationY: -oneStep })).toBe(1);
    expect(computerScrollSteps({ ...geometry, translationY: -oneStep * 0.9 })).toBe(0);
    expect(computerScrollSteps({ ...geometry, translationY: oneStep * 3 })).toBe(-3);
    // Zoomed in 2x, the same finger travel covers half the frame distance.
    expect(
      computerScrollSteps({
        ...geometry,
        zoom: { scale: 2, translateX: 0, translateY: 0 },
        translationY: -oneStep * 2,
      }),
    ).toBe(1);
  });

  it("sends only the wheel clicks a drag adds", () => {
    expect(computerScrollAction(0, 0)).toBeNull();
    expect(computerScrollAction(0, 2)).toEqual({ _tag: "scroll", direction: "down", amount: 2 });
    expect(computerScrollAction(2, -1)).toEqual({ _tag: "scroll", direction: "up", amount: 3 });
  });
});
