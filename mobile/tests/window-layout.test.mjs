import assert from 'node:assert/strict';
import test from 'node:test';
import {
  workspaceLayout,
  paneFrames,
  verticalTabs,
} from '../src/window-layout.ts';

function windowFor(width, height, values = {}) {
  return {
    width,
    height,
    regular: true,
    edge: 'none',
    x: 0,
    y: 0,
    foldWidth: 0,
    foldHeight: 0,
    ...values,
  };
}
test('outer display keeps the entire safe width on either edge', () => {
  for (const edge of ['left', 'right']) {
    const outer = workspaceLayout(
      378,
      644,
      windowFor(378, 644, { edge, regular: false }),
    );
    assert.equal(outer.split, false);
    assert.equal(outer.width, 378);
  }
  assert.equal(workspaceLayout(390, 844).width, 390);
});
test('inner portrait and landscape keep the list and detail readable', () => {
  for (const [width, height, edge] of [
    [669, 870, 'none'],
    [863, 635, 'right'],
    [863, 635, 'left'],
  ]) {
    const l = workspaceLayout(
      width,
      height,
      windowFor(width, height, { edge }),
    );
    assert.ok(l.split && !l.stacked);
    assert.ok(l.primary >= 286 && width - l.primary - l.gap >= 286);
    assert.equal(l.width, width);
  }
});
test('vertical fold stays between panes with either bar position', () => {
  for (const edge of ['left', 'right']) {
    const x = edge === 'left' ? 370 : 455;
    const l = workspaceLayout(
      863,
      635,
      windowFor(863, 635, { edge, x, foldWidth: 28, foldHeight: 635 }),
    );
    const left = l.primary;
    assert.ok(l.split && !l.stacked);
    assert.ok(left < x && left + l.gap > x + 28);
  }
});
test('tabletop reserves the horizontal crease and keeps controls off it', () => {
  const l = workspaceLayout(
    669,
    870,
    windowFor(669, 870, {
      y: 412,
      foldHeight: 46,
      foldWidth: 669,
      edge: 'left',
    }),
  );
  assert.ok(l.split && l.stacked);

  assert.ok(l.primary < 412 && l.primary + l.gap > 458);
});
test('rotation ignores outdated coordinates and a compact window stays single pane', () => {
  const before = windowFor(863, 635, {
    edge: 'left',
    x: 370,
    foldWidth: 28,
    foldHeight: 635,
  });
  assert.deepEqual(
    workspaceLayout(669, 870, before),
    workspaceLayout(669, 870),
  );
  assert.equal(
    workspaceLayout(640, 670, windowFor(640, 670, { regular: false })).split,
    false,
  );
  assert.equal(workspaceLayout(669, 870, undefined, 1.5).split, false);
  assert.equal(workspaceLayout(820, 340).split, false);
});
test('opening from the cover then closing always reserves the complete primary pane', () => {
  for (const [width, height] of [
    [381, 644],
    [867, 635],
    [381, 644],
    [867, 635],
    [669, 865],
    [380, 644],
  ]) {
    const layout = workspaceLayout(
      width,
      height,
      windowFor(width, height, { regular: width > 400, edge: 'right' }),
    );
    const frames = paneFrames(layout, false);
    const actual = width - frames.primary.right;
    assert.ok(actual >= 286);
    if (width > 400) {
      assert.ok(
        !frames.single && actual + layout.gap === frames.secondary.left,
      );
      assert.ok(width - frames.secondary.left >= 286);
    } else {
      assert.equal(actual, width);
      assert.equal(frames.secondary.left, 0);
    }
  }
});
test('a fold in tabletop posture anchors stacked panes and lets the keyboard use one', () => {
  const layout = workspaceLayout(
    669,
    864,
    windowFor(669, 864, { y: 409, foldHeight: 46, foldWidth: 669 }),
  );
  const frames = paneFrames(layout, false);
  assert.equal(frames.primary.right, 0);
  assert.equal(864 - frames.primary.bottom, 403);
  assert.equal(frames.secondary.top, 461);
  assert.ok(paneFrames(layout, true).single);
});
test('tab targets follow the UIKit bar guide and never add a second gutter', () => {
  for (const edge of ['left', 'right']) {
    const x = edge === 'left' ? 10 : 390;
    const guide = windowFor(381, 644, {
      regular: false,
      edge,
      barX: x,
      barY: 200,
      barWidth: 66,
      barHeight: 402,
    });
    const safe = {
      top: 0,
      bottom: 34,
      left: edge === 'left' ? 85 : 0,
      right: edge === 'right' ? 85 : 0,
    };
    const bar = verticalTabs(guide, safe, 466, 678);
    assert.ok(bar.left >= x && bar.left + bar.width <= x + 66);
    assert.ok(bar.top >= 200 && bar.top + bar.height <= 602);
    assert.ok(bar.height >= 5 * 44);
    assert.equal(verticalTabs(guide, safe, 951, 669), undefined);
    assert.equal(
      verticalTabs({ ...guide, barX: 150 }, safe, 466, 678),
      undefined,
    );
    assert.equal(
      verticalTabs({ ...guide, barHeight: 217 }, safe, 466, 678),
      undefined,
    );
  }
});

test('Duo system guide leaves 44 point hit targets and no extra column', () => {
  const guide = windowFor(382, 644, {
    regular: false,
    edge: 'right',
    barX: 394,
    barY: 174,
    barWidth: 48,
    barHeight: 470,
  });
  const bar = verticalTabs(
    guide,
    { left: 0, top: 0, right: 84, bottom: 34 },
    466,
    678,
  );
  assert.equal(bar.left, 394);
  assert.ok(bar.width - 4 >= 44 && (bar.height - 4) / 5 >= 44);
  assert.equal(bar.top + bar.height, 644);
  assert.equal(workspaceLayout(382, 644, guide).width, 382);
});

test('a fractional guide or smaller system bar retains five full size targets', () => {
  const safe = { left: 0, top: 0, bottom: 34, right: 84 };
  const frame = windowFor(382, 644, {
    regular: false,
    edge: 'right',
    barX: 394,
    barY: 174,
    barHeight: 470,
  });
  for (const barWidth of [44, 47.667, 48]) {
    const bar = verticalTabs({ ...frame, barWidth }, safe, 466, 678);
    assert.ok(bar && bar.width >= 44 && bar.width <= barWidth);
    assert.ok(bar.left >= 382 && bar.top + bar.height <= 644);
  }
  assert.equal(
    verticalTabs({ ...frame, barWidth: 43 }, safe, 466, 678),
    undefined,
  );
});

test('short Duo guide still has five 44pt targets inside the frame after border and padding', () => {
  const safe = { left: 0, top: 0, bottom: 34, right: 84 };
  const guide = windowFor(382, 644, {
    edge: 'right',
    barX: 394,
    barY: 174,
    barWidth: 48,
    barHeight: 224,
  });
  const bar = verticalTabs(guide, safe, 466, 678);
  assert.ok(bar && (bar.height - 4) / 5 >= 44);
  assert.ok(bar.top >= 174 && bar.top + bar.height <= 398);
  for (const key of ['barWidth', 'barX', 'height', 'barY', 'barHeight']) {
    assert.equal(
      verticalTabs({ ...guide, [key]: NaN }, safe, 466, 678),
      undefined,
    );
  }
});
