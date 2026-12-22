import assert from 'node:assert/strict';
import test from 'node:test';

import {estimateSize, placeSettingsHats, settingsRows, type LayoutBlock} from './settings-hat-layout.ts';

const prefix = 'kubohiroyakamishibai4_kubohiroyakamishibairuntime4__';

/** A Stage with a flag script, one document of `rows` settings and another script below them. */
function stage(rows: number): Record<string, LayoutBlock> {
  const blocks: Record<string, LayoutBlock> = {
    flag: {opcode: 'event_whenflagclicked', next: null, topLevel: true, x: 48, y: 64},
    settings: {opcode: `${prefix}embeddedYamlConfig`, fields: {DOCUMENT: ['main', null]}, next: 'row0', topLevel: true, x: 48, y: 200},
    other: {opcode: `${prefix}embeddedYaml`, fields: {DOCUMENT: ['scene', null]}, next: 'line', topLevel: true, x: 48, y: 1000},
    line: {opcode: `${prefix}say`, parent: 'other', next: null},
    script: {opcode: `${prefix}embeddedYaml`, fields: {DOCUMENT: ['main', null]}, next: null, topLevel: true, x: 1000, y: 64},
    last: {opcode: 'event_whenstageclicked', next: null, topLevel: true, x: 1000, y: 300},
  };
  for (let index = 0; index < rows; index++) {
    blocks[`row${index}`] = {
      opcode: `${prefix}asset`,
      parent: index ? `row${index - 1}` : 'settings',
      next: index + 1 < rows ? `row${index + 1}` : null,
    };
  }
  return blocks;
}

function place(blocks: Record<string, LayoutBlock>) {
  return placeSettingsHats(blocks, (id) => estimateSize(blocks, id), (id) => ({x: blocks[id]!.x!, y: blocks[id]!.y!}));
}

function assertNoOverlap(blocks: Record<string, LayoutBlock>, placed: Record<string, {x: number; y: number}>) {
  const boxes = Object.entries(placed).map(([id, point]) => ({id, ...point, ...estimateSize(blocks, id)}));
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      // The App's fixed distance is what separates a pair, not the estimated width of the settings.
      if ([a.id, b.id].sort().join() === 'script,settings') continue;
      assert(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
        `${a.id} overlaps ${b.id}`);
    }
  }
}

test('twelve settings rows keep the script directly below its settings', () => {
  const blocks = stage(12);
  const placed = place(blocks)!;
  assert.deepEqual(Object.keys(placed).sort(), ['flag', 'last', 'other', 'script', 'settings']);
  assert.equal(placed.script!.x, placed.settings!.x);
  assert(placed.script!.y > placed.settings!.y && placed.script!.y < placed.other!.y);
  assertNoOverlap(blocks, placed);
});

test('more settings rows put the script to the right, level with its settings', () => {
  const blocks = stage(13);
  const placed = place(blocks)!;
  assert.deepEqual(placed.script, {x: placed.settings!.x + 780, y: placed.settings!.y});
  assertNoOverlap(blocks, placed);
});

test('an arm of a C block counts as one more row', () => {
  const blocks = stage(2);
  blocks.row0!.inputs = {SUBSTACK: [2, 'inner']};
  blocks.inner = {opcode: `${prefix}asset`, parent: 'row0', next: null};
  assert.equal(settingsRows(blocks, 'settings'), 4);
});

test('a project without settings hats keeps its layout', () => {
  const blocks = stage(0);
  delete blocks.settings;
  assert.equal(place(blocks), undefined);
});
