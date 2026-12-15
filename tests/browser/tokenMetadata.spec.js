import { test, expect } from '@playwright/test';

async function fixture(page) {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(() => {
    let tokens = [
      { id: 'hero', metadata: { stats: { hp: 7, zero: 0, flag: false }, keep: 'kept',
        'com.owl-trackers/trackers': [{ name: 'HP', value: 8, max: 20 }],
        'com.owlbear-rodeo-bubbles-extension/metadata': { health: 6, 'max health': 12 },
      } },
      { id: 'other', metadata: { keep: 'other' } },
    ];
    window.OBR.scene.items.getItems = async ids => structuredClone(tokens.filter(token => !ids || ids.includes(token.id)));
    window.OBR.scene.items.updateItems = async (ids, update) => {
      const draft = structuredClone(tokens);
      update(draft.filter(token => ids.includes(token.id)));
      tokens = draft;
    };
  });
}

test('Token metadata API preserves reads, writes, bulk setters and integration behavior without legacy aliases', async ({ page }) => {
  await fixture(page);
  const result = await page.evaluate(async () => {
    const api = window.harness.integrations.Token;
    const owl = await import('/src/commands/integrations/OwlTrackers.js');
    const bubbles = await import('/src/commands/integrations/StatBubbles.js');
    const initial = await api.getMetadata('hero');
    const falsy = [await api.getMetadataProperty('hero', 'stats', 'zero'), await api.getMetadataProperty('hero', 'stats', 'flag')];
    await api.setMetadataValue('hero', 'flag', false);
    await api.updateMetadata('hero', { extra: 'extra' });
    await api.mergeMetadataValue('hero', 'stats', { hp: 9 });
    await api.setMetadataProperty('hero', 'stats', 'zero', 0);
    const stats = await api.getMetadataObject('hero', 'stats');
    await api.setMetadataItemValue('hero', 'com.owl-trackers/trackers', 'HP', 5);
    await api.addMetadataItemValue('hero', 'com.owl-trackers/trackers', 'HP', -2);
    const tracker = await api.getMetadataItemValue('hero', 'com.owl-trackers/trackers', 'HP');
    const integrationTracker = await owl.getValue('hero', 'HP');
    await owl.setValue('hero', 'HP', 4);
    const integrationMax = await owl.getMax('hero', 'HP');
    await bubbles.setValue('hero', 'health', 5);
    const bubble = await bubbles.getValue('hero', 'health');
    const bubbleStats = await bubbles.getAllStats('hero');
    await api.setMetadata(['hero', 'other'], { shared: true });
    await api.setMetadata('hero', metadata => ({ ...metadata, functional: true }));
    await api.deleteMetadataValue('hero', 'extra');
    const oldNames = ['tokenMetadata', 'TokenMetadata', 'getTokenMetadata', 'getTokenMetadataValue',
      'setTokenMetadata', 'updateTokenMetadata', 'mergeTokenMetadata', 'deleteTokenMetadata'];
    const legacyNames = oldNames.filter(name => Object.hasOwn(window.harness.integrations, name) || Object.hasOwn(api, name));
    const watch = api.onMetadataChange('hero', 'stats');
    return { initial, falsy, stats, tracker, integrationTracker, integrationMax, bubble, bubbleStats, legacyNames,
      missing: [await api.getMetadata('missing'), await api.getMetadataValue('missing', 'stats'),
        await api.getMetadataProperty('hero', 'stats', 'missing'), await api.getMetadataObject('hero', 'missing')],
      watch: { integration: watch.integration, eventMethod: watch.eventMethod, metadataKey: watch.metadataKey, tokenId: watch.tokenId, async: Boolean(watch.then) },
      final: await api.getMetadata('hero'), other: await api.getMetadata('other'),
    };
  });
  expect(result.initial.stats).toEqual({ hp: 7, zero: 0, flag: false });
  expect(result.falsy).toEqual([0, false]);
  expect(result.stats).toEqual({ hp: 9, zero: 0, flag: false });
  expect(result.tracker).toBe(3);
  expect(result.integrationTracker).toBe(3);
  expect(result.integrationMax).toBe(20);
  expect(result.bubble).toBe(5);
  expect(result.bubbleStats).toEqual({ health: 5, 'max health': 12 });
  expect(result.legacyNames).toEqual([]);
  expect(result.missing).toEqual([null, null, null, null]);
  expect(result.watch).toEqual({ integration: 'Token', eventMethod: 'onMetadataChange', metadataKey: 'stats', tokenId: 'hero', async: false });
  expect(result.final).toMatchObject({ keep: 'kept', shared: true, functional: true, flag: false });
  expect(result.final).not.toHaveProperty('extra');
  expect(result.other).toEqual({ keep: 'other', shared: true });
});

test('stored v3 projects migrate automatically, persist the new API and execute without resetting state', async ({ page }) => {
  await fixture(page);
  const result = await page.evaluate(async () => {
    const persistence = await import('/src/persistence.js');
    const raw = { schemaVersion: 3, global: { state: {}, computed: {} }, pages: [{
      id: 'sheet', label: 'Sheet', state: { token: 'hero', count: 1 },
      computed: { hp: 'await tokenMetadata.getFlatValue(Page.token, "stats", "hp")' },
      layout: [
        { type: 'counter', label: 'Count', var: 'count', onupdate: ['await tokenMetadata.setFlatValue(Page.token, "stats", "hp", Page.count);'] },
        { type: 'value', var: 'hp', label: 'HP' },
        { type: 'text', text: '${"HP " + await tokenMetadata.getFlatValue(Page.token, "stats", "hp")}' },
        { type: 'button', label: 'Update', onclick: ['await setTokenMetadata(Page.token, "flag", false);', 'Page.count += 1;'] },
      ],
    }] };
    await persistence.writeProject('test-room', raw);
    // Simulate a project saved by the previous version, before write-time migration.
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
    await persistence.writeRuntimeStateChanges('test-room', { sheet: { token: 'hero', count: 9 } });
    const config = await (await import('/src/config.js')).loadConfig();
    await window.harness.mount(config);
    return { saved: await persistence.readProject('test-room'), state: await persistence.readRuntimeState('test-room') };
  });
  expect(result.saved.pages[0].computed.hp).toBe('await Token.getMetadataProperty(Page.token, "stats", "hp")');
  expect(result.saved.pages[0].layout[3].onclick[0]).toBe('await Token.setMetadataValue(Page.token, "flag", false);');
  expect(result.state.sheet).toEqual({ token: 'hero', count: 9 });
  await expect(page.getByRole('spinbutton', { name: 'Count', exact: true })).toHaveValue('9');
  await expect(page.locator('.mh-value-content')).toHaveText('7');
  await expect(page.locator('.mh-layout-text')).toHaveText('HP 7');
  await page.getByRole('button', { name: 'Increase Count', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.harness.integrations.Token.getMetadataProperty('hero', 'stats', 'hp'))).toBe(10);
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Count', exact: true })).toHaveValue('11');
  expect(await page.evaluate(() => window.harness.integrations.Token.getMetadataValue('hero', 'flag'))).toBe(false);
});

test('canonical method references and local helper names work without legacy integration globals', async ({ page }) => {
  await fixture(page);
  const result = await page.evaluate(async () => {
    const { executionSandbox } = await import('/src/engines/ExecutionSandbox.js');
    const integrations = window.harness.integrations;
    return executionSandbox.executeCommand([
      'const { getMetadataValue } = Token;',
      'const read = Token;',
      'var getTokenMetadata = () => "local";',
      'return [await getMetadataValue("hero", "keep"), await read["getMetadataProperty"]("hero", "stats", "zero"), getTokenMetadata()];',
    ].join('\n'), { integrations });
  });
  expect(result).toEqual(['kept', 0, 'local']);
});

test('script completion presents the canonical Token metadata API', async ({ page }) => {
  await fixture(page);
  await page.evaluate(async () => {
    const textarea = document.createElement('textarea');
    textarea.dataset.editorLang = 'javascript';
    textarea.value = 'Token.';
    document.body.appendChild(textarea);
    (await import('/src/configModal/codeEditors.js')).enhanceCodeEditors(textarea);
  });
  const editor = page.locator('.cm-content');
  await editor.click();
  await editor.press('Control+End');
  await editor.press('Control+Space');
  const labels = page.locator('.cm-tooltip-autocomplete .cm-completionLabel');
  await expect(labels.filter({ hasText: /^getMetadata$/ })).toBeVisible();
  await expect(labels.filter({ hasText: /^setMetadataValue$/ })).toHaveCount(1);
  await expect(labels.filter({ hasText: /^getMetadataProperty$/ })).toHaveCount(1);
  await expect(labels.filter({ hasText: /^getTokenMetadata/ })).toHaveCount(0);
  await labels.filter({ hasText: /^getMetadata$/ }).click();
  await expect(editor).toContainText('Token.getMetadata(tokenId)');
});
