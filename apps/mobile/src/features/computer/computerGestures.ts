import { computerFramePoint } from "@akeru/client-runtime/state/computer-viewer";
import type { ComputerAction, ComputerFrame } from "@akeru/contracts";

/**
 * Touch geometry for the iPhone computer viewer. The frame is drawn
 * aspect-fit inside the viewport, then zoomed with a transform around its own
 * center. Every touch is mapped back through that transform to a frame pixel,
 * so a tap lands on the pixel under the finger at any zoom.
 */

export interface ComputerSize {
  readonly width: number;
  readonly height: number;
}

export interface ComputerRect extends ComputerSize {
  readonly left: number;
  readonly top: number;
}

export interface ComputerPoint {
  readonly x: number;
  readonly y: number;
}

/** The transform applied to the fitted frame: scale around its center, then translate. */
export interface ComputerZoom {
  readonly scale: number;
  readonly translateX: number;
  readonly translateY: number;
}

export const IDENTITY_COMPUTER_ZOOM: ComputerZoom = { scale: 1, translateX: 0, translateY: 0 };
export const COMPUTER_MAX_ZOOM = 4;
/** Frame pixels of finger travel per mouse-wheel click sent to the computer. */
export const COMPUTER_SCROLL_STEP_PX = 60;
const MAX_SCROLL = 2000;

type FrameSize = Pick<ComputerFrame, "width" | "height">;

export interface ComputerViewGeometry {
  readonly frame: FrameSize;
  readonly viewport: ComputerSize;
  readonly zoom: ComputerZoom;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The frame's aspect-fit rectangle, centered in the viewport. */
export function fitComputerFrame(frame: FrameSize, viewport: ComputerSize): ComputerRect | null {
  if (viewport.width <= 0 || viewport.height <= 0 || frame.width <= 0 || frame.height <= 0) {
    return null;
  }
  const ratio = Math.min(viewport.width / frame.width, viewport.height / frame.height);
  const width = frame.width * ratio;
  const height = frame.height * ratio;
  return { left: (viewport.width - width) / 2, top: (viewport.height - height) / 2, width, height };
}

/** Where the zoomed frame sits in the viewport. */
export function zoomedComputerRect(geometry: ComputerViewGeometry): ComputerRect | null {
  const fitted = fitComputerFrame(geometry.frame, geometry.viewport);
  if (fitted === null) return null;
  const { scale, translateX, translateY } = geometry.zoom;
  const width = fitted.width * scale;
  const height = fitted.height * scale;
  return {
    left: fitted.left + fitted.width / 2 + translateX - width / 2,
    top: fitted.top + fitted.height / 2 + translateY - height / 2,
    width,
    height,
  };
}

/** Maps a touch in viewport coordinates to a frame pixel, or null when it misses the frame. */
export function computerViewToFrame(
  geometry: ComputerViewGeometry & { readonly point: ComputerPoint },
): ComputerPoint | null {
  const rect = zoomedComputerRect(geometry);
  if (rect === null) return null;
  return computerFramePoint({
    frame: geometry.frame,
    rect,
    clientX: geometry.point.x,
    clientY: geometry.point.y,
  });
}

/**
 * Keeps the zoom between 1x and the maximum, and stops a zoomed frame from
 * being dragged past its edges. A dimension that still fits the viewport stays
 * centered.
 */
export function clampComputerZoom(
  zoom: ComputerZoom,
  frame: FrameSize,
  viewport: ComputerSize,
): ComputerZoom {
  const fitted = fitComputerFrame(frame, viewport);
  if (fitted === null) return IDENTITY_COMPUTER_ZOOM;
  const scale = clamp(Number.isFinite(zoom.scale) ? zoom.scale : 1, 1, COMPUTER_MAX_ZOOM);
  const maxX = Math.max(0, (fitted.width * scale - viewport.width) / 2);
  const maxY = Math.max(0, (fitted.height * scale - viewport.height) / 2);
  return {
    scale,
    // A dimension with no slack stays exactly centered (never -0).
    translateX: maxX === 0 ? 0 : clamp(zoom.translateX, -maxX, maxX),
    translateY: maxY === 0 ? 0 : clamp(zoom.translateY, -maxY, maxY),
  };
}

/**
 * Zooms by a pinch. The frame point that was under the fingers when the pinch
 * began stays under their midpoint, so pinching also pans.
 */
export function pinchComputerZoom(input: {
  readonly frame: FrameSize;
  readonly viewport: ComputerSize;
  readonly start: ComputerZoom;
  readonly startFocal: ComputerPoint;
  readonly focal: ComputerPoint;
  readonly scale: number;
}): ComputerZoom {
  const fitted = fitComputerFrame(input.frame, input.viewport);
  if (fitted === null) return IDENTITY_COMPUTER_ZOOM;
  const centerX = fitted.left + fitted.width / 2;
  const centerY = fitted.top + fitted.height / 2;
  const scale = clamp(input.start.scale * input.scale, 1, COMPUTER_MAX_ZOOM);
  const anchorX = (input.startFocal.x - centerX - input.start.translateX) / input.start.scale;
  const anchorY = (input.startFocal.y - centerY - input.start.translateY) / input.start.scale;
  return clampComputerZoom(
    {
      scale,
      translateX: input.focal.x - centerX - scale * anchorX,
      translateY: input.focal.y - centerY - scale * anchorY,
    },
    input.frame,
    input.viewport,
  );
}

/** Moves a zoomed frame by a one-finger drag while watching. */
export function panComputerZoom(input: {
  readonly frame: FrameSize;
  readonly viewport: ComputerSize;
  readonly start: ComputerZoom;
  readonly translationX: number;
  readonly translationY: number;
}): ComputerZoom {
  return clampComputerZoom(
    {
      scale: input.start.scale,
      translateX: input.start.translateX + input.translationX,
      translateY: input.start.translateY + input.translationY,
    },
    input.frame,
    input.viewport,
  );
}

/** A tap is a left click on the frame pixel under the finger. */
export function computerTapAction(
  geometry: ComputerViewGeometry & { readonly point: ComputerPoint },
): ComputerAction | null {
  const target = computerViewToFrame(geometry);
  return target === null ? null : { _tag: "click", x: target.x, y: target.y, button: "left" };
}

/**
 * A drag scrolls whatever is under the finger where it began. The computer
 * scrolls at the pointer, so the drag first moves the pointer there.
 */
export function computerDragStartAction(
  geometry: ComputerViewGeometry & { readonly point: ComputerPoint },
): ComputerAction | null {
  const target = computerViewToFrame(geometry);
  return target === null ? null : { _tag: "move", x: target.x, y: target.y };
}

/**
 * Whole wheel clicks a drag has covered so far, measured in frame pixels so
 * zooming in gives finer scrolling. Positive scrolls down: like any iPhone
 * list, dragging up reveals what is below.
 */
export function computerScrollSteps(
  geometry: ComputerViewGeometry & { readonly translationY: number },
): number {
  const fitted = fitComputerFrame(geometry.frame, geometry.viewport);
  if (fitted === null) return 0;
  const viewPerFramePixel = (fitted.height * geometry.zoom.scale) / geometry.frame.height;
  const frameDistance = -geometry.translationY / viewPerFramePixel;
  return Math.trunc(frameDistance / COMPUTER_SCROLL_STEP_PX);
}

/** The scroll to send when a drag moves from one step count to the next. */
export function computerScrollAction(
  previousSteps: number,
  nextSteps: number,
): ComputerAction | null {
  const delta = nextSteps - previousSteps;
  if (delta === 0) return null;
  return {
    _tag: "scroll",
    direction: delta > 0 ? "down" : "up",
    amount: Math.min(MAX_SCROLL, Math.abs(delta)),
  };
}
