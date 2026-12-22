/**
 * Keep the script of each document beside its settings on the Stage.
 *
 * App 4.0.119 stores the settings and actors of a document under their own hat
 * (`embeddedYamlConfig`) and puts the script below it, or to its right when there are more than
 * twelve settings rows, so that the script is visible when the work opens. The general clean-up
 * that runs afterwards knows nothing about the pair and may separate them, so this step puts them
 * back by the same rule. It keeps the columns and the order the clean-up chose, and leaves a
 * project without settings hats alone.
 */

export interface LayoutBlock {
  opcode?: string;
  parent?: string | null;
  next?: string | null;
  topLevel?: boolean;
  x?: number;
  y?: number;
  inputs?: Record<string, unknown>;
  fields?: Record<string, unknown>;
}
type Blocks = Record<string, LayoutBlock>;
export interface Size {width: number; height: number}
export interface Point {x: number; y: number}

/** The App's rule: with more rows than this, the script goes to the right of the settings. */
const maximumStackedRows = 12;
/** The App's distance from the settings to a script on their right. */
const settingsWidth = 780;
// The gaps of the SB3 toolchain's clean-up.
const rowGap = 72;
const columnGap = 96;

const isSettingsHat = ({opcode}: LayoutBlock) => opcode?.endsWith('__embeddedYamlConfig') === true;
const isScriptHat = ({opcode}: LayoutBlock) => opcode?.endsWith('__embeddedYaml') === true;

function documentOf({fields}: LayoutBlock): string {
  const field = fields?.DOCUMENT;
  if (!Array.isArray(field) || typeof field[0] !== 'string') throw new Error('A document hat must name its document.');
  return field[0];
}

function childId(input: unknown, blocks: Blocks): string | undefined {
  return Array.isArray(input)
    ? input.slice(1).find((value): value is string => typeof value === 'string' && Object.hasOwn(blocks, value))
    : undefined;
}

/** Count the settings rows as the App does: one per block, and one more per arm that closes a C block. */
export function settingsRows(blocks: Blocks, hatId: string): number {
  let rows = 0;
  for (let id = blocks[hatId]?.next; id; id = blocks[id]?.next) {
    const pending = [id];
    while (pending.length) {
      const block = blocks[pending.pop()!];
      if (!block) continue;
      rows++;
      for (const [name, input] of Object.entries(block.inputs ?? {})) {
        if (!/^SUBSTACK\d*$/u.test(name)) continue;
        rows++;
        for (let child = childId(input, blocks); child; child = blocks[child]?.next ?? undefined) pending.push(child);
      }
    }
  }
  return rows;
}

/** Upper bounds of the drawn size, for builds that do not open the editor. */
export function estimateSize(blocks: Blocks, id: string): Size {
  let width = 0;
  let height = 0;
  for (let current: string | null | undefined = id; current; current = blocks[current]?.next) {
    const block = blocks[current]!;
    // The editor shortens long input texts, so a longer one does not make the row wider.
    const text = (value: unknown) => [...String(value ?? '')].slice(0, 32)
      .reduce((sum, character) => sum + (character.charCodeAt(0) < 0x100 ? 10 : 17), 0);
    let row = 240;
    let rowHeight = 64;
    for (const field of Object.values(block.fields ?? {})) row += 40 + text(Array.isArray(field) ? field[0] : '');
    for (const [name, input] of Object.entries(block.inputs ?? {})) {
      const child = childId(input, blocks);
      if (/^SUBSTACK\d*$/u.test(name)) {
        const nested = child ? estimateSize(blocks, child) : {width: 0, height: 32};
        width = Math.max(width, nested.width + 64);
        height += nested.height + 40;
      } else if (child) {
        const reporter = estimateSize(blocks, child);
        row += reporter.width;
        rowHeight = Math.max(rowHeight, reporter.height + 16);
      } else {
        const primitive = Array.isArray(input) ? input.find(Array.isArray) : undefined;
        row += 40 + text(primitive?.[1]);
      }
    }
    width = Math.max(width, row);
    height += rowHeight;
  }
  return {width, height};
}

/**
 * The positions of all Stage scripts, or undefined when the Stage has no settings hats.
 * `sizeOf` gives the drawn size of a script; `positionOf` the place the clean-up gave it.
 */
export function placeSettingsHats(
  blocks: Blocks,
  sizeOf: (id: string) => Size,
  positionOf: (id: string) => Point,
): Record<string, Point> | undefined {
  const scripts = Object.keys(blocks).filter((id) => blocks[id]!.topLevel === true);
  const settings = new Map(scripts.filter((id) => isSettingsHat(blocks[id]!)).map((id) => [documentOf(blocks[id]!), id]));
  if (settings.size === 0) return undefined;
  const pairs = new Map<string, {settingsId: string; scriptId: string}>();
  for (const scriptId of scripts.filter((id) => isScriptHat(blocks[id]!))) {
    const settingsId = settings.get(documentOf(blocks[scriptId]!));
    if (!settingsId) continue;
    pairs.set(settingsId, {settingsId, scriptId});
    pairs.set(scriptId, {settingsId, scriptId});
  }
  const ordered = scripts.map((id) => ({id, ...positionOf(id)})).sort((left, right) => left.x - right.x || left.y - right.y);
  const columns = new Map<number, typeof ordered>();
  for (const script of ordered) columns.set(script.x, [...columns.get(script.x) ?? [], script]);

  const placed: Record<string, Point> = {};
  let left = ordered[0]!.x;
  const top = Math.min(...ordered.map(({y}) => y));
  for (const column of columns.values()) {
    let y = top;
    let width = 0;
    for (const {id} of column) {
      if (placed[id]) continue;
      const pair = pairs.get(id);
      const size = sizeOf(pair?.settingsId ?? id);
      placed[pair?.settingsId ?? id] = {x: left, y};
      if (pair) {
        const script = sizeOf(pair.scriptId);
        if (settingsRows(blocks, pair.settingsId) > maximumStackedRows) {
          placed[pair.scriptId] = {x: left + settingsWidth, y};
          size.width = settingsWidth + script.width;
          size.height = Math.max(size.height, script.height);
        } else {
          placed[pair.scriptId] = {x: left, y: y + size.height + rowGap};
          size.width = Math.max(size.width, script.width);
          size.height += rowGap + script.height;
        }
      }
      y += Math.ceil(size.height) + rowGap;
      width = Math.max(width, size.width);
    }
    // A column whose scripts all moved to the documents before it leaves no space behind.
    if (width > 0) left += Math.ceil(width) + columnGap;
  }
  return Object.fromEntries(Object.entries(placed).map(([id, {x, y}]) => [id, {x: Math.round(x), y: Math.round(y)}]));
}
