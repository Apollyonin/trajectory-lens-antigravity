export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Bounds = Point & Size;
export type Camera = Point & { scale: number };

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;
const PADDING = 16;

export function actualSize(start: Point): Camera {
  return { x: PADDING - start.x, y: PADDING - start.y, scale: 1 };
}

export function fitGraph(bounds: Bounds, viewport: Size): Camera {
  const pad = Math.min(PADDING, viewport.width / 4, viewport.height / 4);
  const scale = Math.min(1,
    (viewport.width - 2 * pad) / bounds.width,
    (viewport.height - 2 * pad) / bounds.height);
  return {
    x: (viewport.width - bounds.width * scale) / 2 - bounds.x * scale,
    y: (viewport.height - bounds.height * scale) / 2 - bounds.y * scale,
    scale,
  };
}

export function zoomGraph(view: Camera, anchor: Point, factor: number, fitScale = MIN_SCALE): Camera {
  // For a large graph, manual zoom can go all the way back down to Fit.
  const floor = Math.min(MIN_SCALE, fitScale, view.scale);
  const scale = Math.max(floor, Math.min(MAX_SCALE, view.scale * factor));
  const ratio = scale / view.scale;
  return {
    x: anchor.x + (view.x - anchor.x) * ratio,
    y: anchor.y + (view.y - anchor.y) * ratio,
    scale,
  };
}

export function cameraTransform({ x, y, scale }: Camera) {
  return `translate(${x}, ${y}) scale(${scale})`;
}
