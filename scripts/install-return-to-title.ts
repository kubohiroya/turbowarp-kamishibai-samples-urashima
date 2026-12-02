import assert from 'node:assert/strict';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

const event = 'kamishibaiReturnToTitle';
const broadcastId = `${event}Broadcast`;
const hatId = `${event}Hat`;
const showId = `${event}Show`;

/** Call the App's normal launch title command when the story sends its final broadcast. */
export function installReturnToTitle(bytes: Uint8Array) {
  const archive = unzipSync(bytes);
  const project = JSON.parse(strFromU8(archive['project.json']!));
  const stage = project.targets.find((target: {isStage: boolean}) => target.isStage);
  assert(stage, 'The App base must have a Stage.');
  const launchCommands = (Object.values(stage.blocks) as {opcode: string; next: string | null}[])
    .filter((block) => block.opcode === 'event_whenflagclicked')
    .flatMap((block) => block.next ? [stage.blocks[block.next]] : []);
  const title = launchCommands.find((block) => block?.opcode.endsWith('_showTitle'));
  assert(title, 'The App base must supply its launch title command.');
  if (
    stage.broadcasts[broadcastId] === event &&
    stage.blocks[hatId]?.next === showId &&
    stage.blocks[showId]?.opcode === title.opcode
  ) return bytes;
  assert(!stage.broadcasts[broadcastId] && !stage.blocks[hatId] && !stage.blocks[showId]);
  stage.broadcasts[broadcastId] = event;
  stage.blocks[hatId] = {
    opcode: 'event_whenbroadcastreceived', next: showId, parent: null, inputs: {},
    fields: {BROADCAST_OPTION: [event, broadcastId]}, shadow: false, topLevel: true,
    x: 0, y: 240,
  };
  stage.blocks[showId] = {...title, next: null, parent: hatId};
  archive['project.json'] = strToU8(JSON.stringify(project));
  return zipSync(archive, {mtime: new Date(1980, 0, 1)});
}
