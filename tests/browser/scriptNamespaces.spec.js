import { test, expect } from '@playwright/test';

async function fixture(page) {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(() => {
    let items = [
      { id: 'hero', type: 'IMAGE', layer: 'CHARACTER', name: 'Hero', text: { plainText: 'Champion' }, metadata: {
        'com.owl-trackers/trackers': [{ name: 'HP', value: 8, max: 12 }],
      } },
      { id: 'map', type: 'IMAGE', layer: 'MAP', metadata: {} },
      { id: 'hp', type: 'TEXT', layer: 'ATTACHMENT', attachedTo: 'hero', name: 'HP', visible: true, metadata: { 'com.owl-trackers/trackers': [] } },
      { id: 'condition', type: 'SHAPE', layer: 'ATTACHMENT', attachedTo: 'hero', name: 'Condition', visible: true, metadata: { 'com.conditions-markers/conditions': {} } },
    ];
    window.OBR.scene.items.getItems = async ids => structuredClone(items.filter(item => !ids || ids.includes(item.id)));
    window.OBR.scene.items.updateItems = async (ids, update) => {
      const draft = structuredClone(items);
      update(draft.filter(item => ids.includes(item.id)));
      items = draft;
    };
    for (const [scope, initial] of [['player', { keep: true, score: 0 }], ['scene', { id: 'scene-metadata-id', keep: true }], ['room', { keep: true, turn: 1 }]]) {
      let metadata = initial;
      window.OBR[scope].getMetadata = async () => structuredClone(metadata);
      window.OBR[scope].setMetadata = async updates => {
        for (const [key, value] of Object.entries(updates)) {
          if (value === undefined) delete metadata[key];
          else metadata[key] = structuredClone(value);
        }
      };
    }
    window.OBR.player.getName = async () => 'Ada';
    window.OBR.player.getRole = async () => 'GM';
    window.OBR.player.hasPermission = async permission => permission === 'CREATE_ITEMS';
    window.OBR.scene.onMetadataChange = callback => {
      callback({ changed: true });
      return () => { window.sceneListenerStopped = true; };
    };
  });
}

test('four legacy modules are available only through Player, Scene, Room and Token', async ({ page }) => {
  await fixture(page);
  const result = await page.evaluate(async () => {
    const { Player, Scene, Room, Token } = window.harness.integrations;
    const metadata = {};
    for (const [name, api] of Object.entries({ Player, Scene, Room })) {
      await api.setMetadataValue('stats', { hp: 1, flag: false });
      await api.mergeMetadataValue('stats', { hp: 2 });
      await api.updateMetadata({ remove: 'value' });
      await api.deleteMetadataValue('remove');
      metadata[name] = await api.getMetadata();
    }
    let observed;
    const stop = Scene.subscribeMetadataChanges(value => { observed = value; });
    stop();
    await Scene.updateItem('hero', { name: 'Renamed' });
    const attachments = await Token.getAttachments('hero');
    const grouped = await Token.getAttachmentsGroupedByType('hero');
    await Token.setAttachmentVisible('hp', false);
    await Token.setAttachmentsVisible(['hp', 'condition'], true);
    const watch = [Player, Scene, Room].map(api => api.onMetadataChange('stats'));
    return {
      metadata,
      identity: [await Player.getId(), await Player.getName(), await Player.getRole(), await Player.hasPermission('CREATE_ITEMS')],
      scene: { id: await Scene.getId(), tokens: (await Scene.getTokens()).map(item => item.id), item: (await Scene.getItem('hero')).name, missing: await Scene.getItem('missing') },
      attachments: attachments.map(item => item.id),
      byType: (await Token.getAttachmentsByType('hero', 'TEXT')).map(item => item.id),
      byName: (await Token.getAttachmentsByName('hero', /^HP$/)).map(item => item.id),
      byMetadata: (await Token.getAttachmentsWithMetadata('hero', 'com.owl-trackers/trackers')).map(item => item.id),
      found: (await Token.findAttachment('hero', 'HP')).id,
      conditions: (await Token.getConditionMarkerAttachments('hero')).map(item => item.id),
      trackers: (await Token.getTrackerAttachments('hero')).map(item => item.id),
      tracker: await Token.getTracker('hero', 'HP'), values: await Token.getTrackerValues('hero'), label: await Token.getLabel('hero'),
      groups: Object.keys(grouped).sort(), visible: (await Token.getAttachments('hero')).every(item => item.visible),
      observed, stopped: window.sceneListenerStopped,
      watches: watch.map(value => ({ integration: value.integration, scope: value.scope, async: Boolean(value.then) })),
      oldNamespaces: ['playerMetadata', 'sceneMetadata', 'roomMetadata', 'tokenAttachments'].filter(name => Object.hasOwn(window.harness.integrations, name)),
    };
  });
  for (const metadata of Object.values(result.metadata)) {
    expect(metadata).toMatchObject({ keep: true, stats: { hp: 2, flag: false } });
    expect(metadata).not.toHaveProperty('remove');
  }
  expect(result.identity).toEqual(['test-player', 'Ada', 'GM', true]);
  expect(result.scene).toEqual({ id: 'scene-metadata-id', tokens: ['hero'], item: 'Renamed', missing: null });
  expect(result.attachments).toEqual(['hp', 'condition']);
  expect(result.byType).toEqual(['hp']);
  expect(result.byName).toEqual(['hp']);
  expect(result.byMetadata).toEqual(['hp']);
  expect(result.found).toBe('hp');
  expect(result.conditions).toEqual(['condition']);
  expect(result.trackers).toEqual(['hp']);
  expect(result.tracker).toEqual({ name: 'HP', value: 8, max: 12 });
  expect(result.values).toEqual({ HP: 8 });
  expect(result.label).toBe('Champion');
  expect(result.groups).toEqual(['SHAPE', 'TEXT']);
  expect(result.visible).toBe(true);
  expect(result.observed).toEqual({ changed: true });
  expect(result.stopped).toBe(true);
  expect(result.watches).toEqual([
    { integration: 'Player', scope: 'player', async: false }, { integration: 'Scene', scope: 'scene', async: false }, { integration: 'Room', scope: 'room', async: false },
  ]);
  expect(result.oldNamespaces).toEqual([]);
});

test('mathjs is the only Math in sync, async, commands, text bindings and tooltips', async ({ page }) => {
  await fixture(page);
  const result = await page.evaluate(async () => {
    const { executionSandbox } = await import('/src/engines/ExecutionSandbox.js');
    return {
      sync: executionSandbox.executeSync('Math.round(-1.5) + Math.sum([1, 2, 3])'),
      async: await executionSandbox.executeAsync('Math.round(-1.5)'),
      command: await executionSandbox.executeCommand('return [Math.round(-1.5), Math.sum([2, 3]), typeof round, typeof min, typeof random, typeof sum, typeof Math.imul];'),
      native: window.Math.round(-1.5),
    };
  });
  expect(result).toEqual({ sync: 4, async: -2, command: [-2, 5, 'undefined', 'undefined', 'undefined', 'undefined', 'undefined'], native: -1 });
  await page.evaluate(async () => window.harness.mount({ schemaVersion: 3, global: {}, pages: [{
    id: 'math', state: {}, computed: { result: 'round(-1.5)' }, layout: [
      { type: 'value', var: 'result', label: 'Result' },
      { type: 'text', text: 'Rounded ${round(-1.5)}; sum ${sum([1, 2, 3])}' },
      { type: 'button', label: 'Math help', onclick: ['void 0;'], tooltip: 'Rounded ${round(-1.5)}; pi ${Math.PI.toFixed(2)}' },
    ],
  }] }));
  await expect(page.locator('.mh-value-content')).toHaveText('-2');
  await expect(page.locator('.mh-layout-text')).toHaveText('Rounded -2; sum 6');
  await page.getByRole('button', { name: 'Math help', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Rounded -2; pi 3.14');
});

test('old namespace scripts migrate, persist and evaluate asynchronously without resetting state', async ({ page }) => {
  await fixture(page);
  const saved = await page.evaluate(async () => {
    const persistence = await import('/src/persistence.js');
    const raw = { schemaVersion: 3, global: { state: {}, computed: {} }, pages: [{
      id: 'sheet', label: 'Sheet', state: { count: 1 }, computed: {
        player: 'playerMetadata.getPlayerName()', scene: 'sceneMetadata.getSceneItem("hero").then(item => item.name)',
        room: 'roomMetadata.getRoomMetadata("turn")', attachments: 'tokenAttachments.getTokenAttachments("hero").then(items => items.length)',
        rounded: 'round(-1.5)',
      }, layout: ['player', 'scene', 'room', 'attachments', 'rounded'].map(varName => ({ type: 'value', label: varName, var: varName })),
    }] };
    await persistence.writeProject('test-room', raw);
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(persistence.roomDatabaseName('test-room'));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('pages', 'readwrite');
        tx.objectStore('pages').put({ id: 'sheet', definition: raw.pages[0] });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
    await persistence.writeRuntimeStateChanges('test-room', { sheet: { count: 9 } });
    const config = await (await import('/src/config.js')).loadConfig();
    await window.harness.mount(config);
    return { project: await persistence.readProject('test-room'), state: await persistence.readRuntimeState('test-room') };
  });
  await expect(page.locator('.mh-value-content')).toHaveText(['Ada', 'Hero', '1', '2', '-2']);
  expect(saved.project.pages[0].computed).toEqual({
    player: 'Player.getName()', scene: 'Scene.getItem("hero").then(item => item.name)',
    room: 'Room.getMetadataValue("turn")', attachments: 'Token.getAttachments("hero").then(items => items.length)', rounded: 'Math.round(-1.5)',
  });
  expect(saved.state.sheet.count).toBe(9);
});

test('Studio completion exposes canonical namespace methods and mathjs constants', async ({ page }) => {
  await fixture(page);
  await page.evaluate(async () => {
    const textarea = document.createElement('textarea');
    textarea.dataset.editorLang = 'javascript';
    document.body.appendChild(textarea);
    (await import('/src/configModal/codeEditors.js')).enhanceCodeEditors(textarea);
  });
  const editor = page.locator('.cm-content');
  for (const [namespace, method] of [['MacroHero', 'setPage'], ['MacroHero', 'setTitle'], ['MacroHero', 'setPageTitle'], ['MacroHero', 'getPages'], ['Player', 'getMetadataValue'], ['Room', 'updateMetadata'], ['Scene', 'subscribeMetadataChanges'], ['Token', 'getAttachments'], ['Math', 'round'], ['Math', 'pi']]) {
    await editor.fill(`${namespace}.${method.slice(0, 3)}`);
    await editor.press('Control+End');
    await editor.press('Control+Space');
    await expect(page.locator('.cm-tooltip-autocomplete .cm-completionLabel').filter({ hasText: new RegExp(`^${method}$`) })).toHaveCount(1);
    if (namespace === 'Math' && method === 'round') {
      await expect(page.locator('.mh-completion-signature')).toHaveText('Math.round(value, decimals)');
    }
    await editor.press('Escape');
  }
});
