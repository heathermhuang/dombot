export type Geometry = {
  width: number;
  height: number;
  regular: boolean;
  edge: 'left' | 'right' | 'none';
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
  edge: Geometry['edge'];
  rail: number;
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
  const edge = native?.edge ?? 'none';
  const sidewaysFold = !!native?.foldHeight && native.foldWidth > width * 0.6;
  const rail =
    edge !== 'none' && !sidewaysFold && width >= 338 && height >= 410
      ? width < 540
        ? 54
        : 68
      : 0;
  const available = width - rail;
  const minimum = fontScale > 1.35 ? 338 : 286;
  const compact = {
    split: false,
    stacked: false,
    gap: 0,
    primary: 0,
    edge,
    rail,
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
    const first = native.x - (edge === 'left' ? rail : 0) - 6;
    const gap = native.foldWidth + 12;
    if (first >= 248 && available - first - gap >= 248)
      return { ...compact, split: true, primary: first, gap };
  }
  if (
    native?.regular === false ||
    available < Math.max(610, minimum * 2 + 1) ||
    height < 400
  )
    return compact;
  return {
    ...compact,
    split: true,
    primary: Math.max(minimum, Math.min(440, Math.round(available * 0.455))),
    gap: 1,
  };
}
