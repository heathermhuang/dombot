import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceLayout } from '../src/window-layout.ts';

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
test('outer display keeps one screen and follows the system bar edge', () => {
  for (const edge of ['left', 'right']) {
    const outer = workspaceLayout(
      378,
      644,
      windowFor(378, 644, { edge, regular: false }),
    );
    assert.equal(outer.split, false);
    assert.equal(outer.edge, edge);
    assert.equal(outer.rail, 54);
  }
  assert.equal(workspaceLayout(390, 844).rail, 0);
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
    assert.ok(l.primary >= 286 && width - l.rail - l.primary - l.gap >= 286);
    assert.equal(l.rail, edge === 'none' ? 0 : 68);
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
    const left = l.primary + (edge === 'left' ? l.rail : 0);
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
  assert.equal(l.rail, 0);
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
  assert.equal(
    workspaceLayout(320, 610, windowFor(320, 610, { edge: 'right' })).rail,
    0,
  );
});
