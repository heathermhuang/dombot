export type Geometry = {
  width: number;
  height: number;
  regular: boolean;
  edge: 'left' | 'right' | 'none';
  barX?: number;
  barY?: number;
  barWidth?: number;
  barHeight?: number;
  x: number;
  y: number;
  foldWidth: number;
  foldHeight: number;
};
export type Workspace = {
  split: boolean;
  stacked: boolean;
  gap: number;
  primary: number;
  width: number;
  height: number;
};

export function workspaceLayout(
  width: number,
  height: number,
  metrics?: Geometry,
  fontScale = 1,
): Workspace {
  // Never apply stale coordinates from before a fold, resize or rotation.
  const native =
    metrics &&
    Math.abs(metrics.width - width) < 2 &&
    Math.abs(metrics.height - height) < 2
      ? metrics
      : undefined;
  const sidewaysFold = !!native?.foldHeight && native.foldWidth > width * 0.6;
  const minimum = fontScale > 1.35 ? 338 : 286;
  const compact = {
    split: false,
    stacked: false,
    gap: 0,
    primary: 0,
    width,
    height,
  };
  if (native && sidewaysFold) {
    const first = native.y - 6;
    if (first >= 220 && height - native.y - native.foldHeight >= 226)
      return {
        ...compact,
        split: true,
        stacked: true,
        primary: first,
        gap: native.foldHeight + 12,
      };
  }
  if (native?.foldWidth && native.foldHeight > height * 0.6) {
    const first = native.x - 6;
    const gap = native.foldWidth + 12;
    if (first >= 248 && width - first - gap >= 248)
      return { ...compact, split: true, primary: first, gap };
  }
  if (
    native?.regular === false ||
    width < Math.max(610, minimum * 2 + 1) ||
    height < 400
  )
    return compact;
  return {
    ...compact,
    split: true,
    primary: Math.min(
      width - minimum - 1,
      Math.max(minimum, Math.min(440, Math.round(width * 0.455))),
    ),
    gap: 1,
  };
}

// All coordinates are relative to the current safe content area. Keep each
// pane anchored when flex layout would otherwise reuse a pre-fold basis.
export function paneFrames(
  layout: Workspace,
  keyboard: boolean,
  height = layout.height,
) {
  const { split, stacked, primary, gap, width } = layout;
  const single = !split || (stacked && keyboard);
  const offset = single ? 0 : primary + gap;
  return {
    single,
    primary: {
      right: single || stacked ? 0 : width - primary,
      bottom: single || !stacked ? 0 : height - primary,
    },
    secondary: { left: stacked ? 0 : offset, top: stacked ? offset : 0 },
  };
}

export function verticalTabs(
  geometry: Geometry | undefined,
  safe: { left: number; right: number; top: number; bottom: number },
  width: number,
  height: number,
) {
  if (
    !geometry ||
    geometry.edge === 'none' ||
    Math.abs(geometry.width + safe.left + safe.right - width) >= 2 ||
    Math.abs(geometry.height + safe.top + safe.bottom - height) >= 2
  )
    return;
  const {
    barX: x = 0,
    barY: y = 0,
    barWidth: w = 0,
    barHeight: h = 0,
  } = geometry;
  // Only place controls inside UIKit's guide. A narrow or unavailable guide
  // falls back to the horizontal tab bar inside the safe area.
  if (
    ![
      geometry.width,
      geometry.height,
      x,
      y,
      w,
      h,
      width,
      height,
      safe.left,
      safe.right,
      safe.top,
      safe.bottom,
    ].every(Number.isFinite) ||
    w < 44 ||
    h < 224 ||
    x < 0 ||
    y < 0 ||
    x + w > width + 1 ||
    y + h > height + 1
  )
    return;
  if (
    geometry.edge === 'right'
      ? x < width - safe.right - 1
      : x + w > safe.left + 1
  )
    return;
  // Four points are reserved for the outer border and padding. Rounding
  // each tab down first makes a 224-point guide too small.
  const barHeight = Math.min(300, h);
  const size = Math.min(w, 64);
  return {
    left: x + (w - size) / 2,
    top: y + h - barHeight,
    width: size,
    height: barHeight,
  };
}
