import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, prepareConfigForSave } from '../src/configSchema.js';

const project = page => ({ schemaVersion: 3, global: { state: {}, computed: {} }, pages: [{
  id: 'sheet', label: 'Sheet', state: {}, computed: {}, layout: [], ...page,
}] });

test('color expressions migrate script namespaces while literal CSS colors remain unchanged', () => {
  const config = normalizeConfig(project({ layout: [{ type: 'matrix', color: '#c8adff', children: [
    { type: 'matrixButton', color: '${playerMetadata.getPlayerName() === "Ada" ? "red" : "blue"}',
      borderColor: '${roomMetadata.getRoomMetadata("border")}' },
  ] }] }));
  const matrix = config.pages[0].layout[0];
  assert.equal(matrix.color, '#c8adff');
  assert.equal(matrix.children[0].color, '${Player.getName() === "Ada" ? "red" : "blue"}');
  assert.equal(matrix.children[0].borderColor, '${Room.getMetadataValue("border")}');
});

test('Player, Scene, Room and attachment modules migrate to their public namespaces', () => {
  const config = normalizeConfig(project({
    computed: { player: 'await playerMetadata.getAllPlayerMetadata()',
      scene: { eval: 'await sceneMetadata.getSceneMetadataValue("stats")' },
      room: 'await roomMetadata.getRoomMetadata("turn")',
      label: 'await tokenAttachments.getTokenLabel(Page.token)' },
    layout: [{ type: 'button', onclick: [
      'await playerMetadata.setPlayerMetadata("stats", { hp: 3 });',
      'await playerMetadata.updatePlayerMetadata({ turn: 1 });',
      'await playerMetadata.mergePlayerMetadata("stats", { hp: 4 });',
      'await playerMetadata.deletePlayerMetadata("turn");',
      'await playerMetadata.getPlayerId(); await playerMetadata.getPlayerName();',
      'await playerMetadata.getPlayerRole(); await playerMetadata.hasPlayerPermission("CREATE_ITEMS");',
      'await sceneMetadata.getSceneMetadata(); await sceneMetadata.setSceneMetadata("key", 1);',
      'await sceneMetadata.updateSceneMetadata({ key: 2 }); await sceneMetadata.mergeSceneMetadata("stats", { hp: 1 });',
      'await sceneMetadata.deleteSceneMetadata("key"); await sceneMetadata.getSceneId();',
      'await sceneMetadata.getSceneTokens(); await sceneMetadata.getSceneItem(Page.token);',
      'await sceneMetadata.updateSceneItem(Page.token, { name: "Hero" });',
      'const stop = sceneMetadata.onSceneMetadataChange(value => console.log(value)); stop();',
      'await roomMetadata.getAllRoomMetadata(); await roomMetadata.setRoomMetadata("turn", 1);',
      'await roomMetadata.updateRoomMetadata({ turn: 2 }); await roomMetadata.mergeRoomMetadata("stats", { hp: 2 });',
      'await roomMetadata.deleteRoomMetadata("turn");',
    ] }],
  }));
  const page = config.pages[0];
  assert.equal(page.computed.player, 'await Player.getMetadata()');
  assert.equal(page.computed.scene.eval, 'await Scene.getMetadataValue("stats")');
  assert.equal(page.computed.room, 'await Room.getMetadataValue("turn")');
  assert.equal(page.computed.label, 'await Token.getLabel(Page.token)');
  assert.deepEqual(page.layout[0].onclick, [
    'await Player.setMetadataValue("stats", { hp: 3 });',
    'await Player.updateMetadata({ turn: 1 });',
    'await Player.mergeMetadataValue("stats", { hp: 4 });',
    'await Player.deleteMetadataValue("turn");',
    'await Player.getId(); await Player.getName();',
    'await Player.getRole(); await Player.hasPermission("CREATE_ITEMS");',
    'await Scene.getMetadata(); await Scene.setMetadataValue("key", 1);',
    'await Scene.updateMetadata({ key: 2 }); await Scene.mergeMetadataValue("stats", { hp: 1 });',
    'await Scene.deleteMetadataValue("key"); await Scene.getId();',
    'await Scene.getTokens(); await Scene.getItem(Page.token);',
    'await Scene.updateItem(Page.token, { name: "Hero" });',
    'const stop = Scene.subscribeMetadataChanges(value => console.log(value)); stop();',
    'await Room.getMetadata(); await Room.setMetadataValue("turn", 1);',
    'await Room.updateMetadata({ turn: 2 }); await Room.mergeMetadataValue("stats", { hp: 2 });',
    'await Room.deleteMetadataValue("turn");',
  ]);
});

test('attachment migration preserves filters, tracker objects and visibility methods', () => {
  const config = normalizeConfig(project({ layout: [{ type: 'button', onclick: [
    'await tokenAttachments.getTokenAttachments(id);',
    'await tokenAttachments.getAttachmentsByType(id, "IMAGE");',
    'await tokenAttachments.getAttachmentsByName(id, /HP/);',
    'await tokenAttachments.getAttachmentsWithMetadata(id, "key");',
    'await tokenAttachments.findAttachment(id, "HP");',
    'await tokenAttachments.setAttachmentVisible(id, false);',
    'await tokenAttachments.setAttachmentsVisible(ids, true);',
    'await tokenAttachments.getConditionMarkers(id);',
    'await tokenAttachments.getTrackers(id);',
    'await tokenAttachments.getTrackerValue(id, "HP");',
    'await tokenAttachments.getAllTrackerValues(id);',
    'await tokenAttachments.getAttachmentsGroupedByType(id);',
  ] }] }));
  assert.deepEqual(config.pages[0].layout[0].onclick, [
    'await Token.getAttachments(id);', 'await Token.getAttachmentsByType(id, "IMAGE");',
    'await Token.getAttachmentsByName(id, /HP/);', 'await Token.getAttachmentsWithMetadata(id, "key");',
    'await Token.findAttachment(id, "HP");', 'await Token.setAttachmentVisible(id, false);',
    'await Token.setAttachmentsVisible(ids, true);', 'await Token.getConditionMarkerAttachments(id);',
    'await Token.getTrackerAttachments(id);', 'await Token.getTracker(id, "HP");',
    'await Token.getTrackerValues(id);', 'await Token.getAttachmentsGroupedByType(id);',
  ]);
});

test('math calls, references, constants, display bindings and events migrate automatically', () => {
  const raw = project({ computed: { value: 'round(-1.5) + sum([1, 2]) + min(2, 4) + random() + pi',
    constants: 'Math.PI + Math.E + Math.trunc(-2.8)' },
    hooks: [{ id: 'changed', watch: 'SceneMetadata.onChange("stats")',
      condition: 'max(Event.value, 0) > 1', commands: ['await RoomMetadata.getRoomMetadata("key");'] }],
    layout: [{ type: 'text', text: 'Result ${floor(Page.value)}; ${Math.PI}',
      tooltip: '${Math.E}', children: [{ type: 'button', onclick: ['const f = round;', 'const object = { random };'] }] }],
  });
  const saved = prepareConfigForSave(raw);
  const page = saved.pages[0];
  assert.equal(page.computed.value, 'Math.round(-1.5) + Math.sum([1, 2]) + Math.min(2, 4) + Math.random() + Math.pi');
  assert.equal(page.computed.constants, 'Math.pi + Math.e + Math.fix(-2.8)');
  assert.equal(page.hooks[0].watch, 'Scene.onMetadataChange("stats")');
  assert.equal(page.hooks[0].condition, 'Math.max(Event.value, 0) > 1');
  assert.deepEqual(page.hooks[0].commands, ['await Room.getMetadataValue("key");']);
  assert.equal(page.layout[0].text, 'Result ${Math.floor(Page.value)}; ${Math.pi}');
  assert.equal(page.layout[0].tooltip, '${Math.e}');
  assert.deepEqual(page.layout[0].children[0].onclick, ['const f = Math.round;', 'const object = { random: Math.random };']);
  assert.deepEqual(prepareConfigForSave(saved), saved);
});

test('migration preserves local functions, scoped namespaces, comments and literal data', () => {
  const commands = [
    'const text = "round(3) playerMetadata.getPlayerId()"; // min(1, 2)',
    'function local(random, playerMetadata) { return random() + playerMetadata.getPlayerId(); }',
    'const Math = custom; const Player = custom;',
    'round(2); playerMetadata.getPlayerId();',
  ];
  const config = normalizeConfig(project({ layout: [{ type: 'button', onclick: commands }] }));
  assert.deepEqual(config.pages[0].layout[0].onclick, commands);
  assert.ok(config._migration.messages.some(message => message.includes('manual update')));
});

test('unsupported native Math members and dynamic legacy modules are reported', () => {
  const config = normalizeConfig(project({ computed: { native: 'Math.imul(2, 3)', dynamic: 'roomMetadata[Page.method]("key")' } }));
  assert.equal(config.pages[0].computed.native, 'Math.imul(2, 3)');
  assert.equal(config.pages[0].computed.dynamic, 'roomMetadata[Page.method]("key")');
  assert.equal(config._migration.messages.filter(message => message.includes('manual update')).length, 2);
});

test('declared variable references are preserved when their names also exist in mathjs', () => {
  const config = normalizeConfig(project({ state: { count: 1, max: 2 }, computed: {
    doubled: 'count * 2', sum: 'sum([1, 2, 3])', maximum: 'max(1, 3)',
  }, layout: [{ type: 'text', text: '${count} / ${max}' }] }));
  assert.equal(config.pages[0].computed.doubled, 'count * 2');
  assert.equal(config.pages[0].computed.sum, 'Math.sum([1, 2, 3])');
  assert.equal(config.pages[0].computed.maximum, 'Math.max(1, 3)');
  assert.equal(config.pages[0].layout[0].text, '${count} / ${max}');
});
