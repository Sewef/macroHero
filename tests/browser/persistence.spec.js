import { test, expect } from '@playwright/test';

const config = {
  schemaVersion: 3, global: { title: 'Stored project', state: {}, computed: {} },
  pages: [{ id: 'sheet', label: 'Sheet', state: { count: 1, other: 2 }, computed: { doubled: 'Page.count * 2' }, layout: [
    { type: 'counter', var: 'count', label: 'Count' }, { type: 'value', var: 'doubled', label: 'Double' },
  ] }],
};

async function restore(page) {
  await page.waitForFunction(() => window.harness);
  await page.evaluate(async () => {
    const { loadConfig } = await import('/src/config.js');
    await window.harness.mount(await loadConfig());
  });
}

test('native IndexedDB deletes the old shared database and isolates rooms', async ({ page }) => {
  await page.goto('/tests/browser/fixture.html');
  const result = await page.evaluate(async raw => {
    localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw));
    localStorage.setItem('macroHero_evaluatedVariables_test-room', JSON.stringify({ sheet: { count: 9 } }));
    const old = await new Promise((resolve, reject) => {
      const request = indexedDB.open('macrohero', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('old');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    old.close();
    const storage = await import('/src/persistence.js');
    const project = await storage.readProject('test-room');
    const state = await storage.readRuntimeState('test-room');
    await storage.writeRuntimeStateChanges('another/room', { sheet: { count: 100 } });
    return { project, state, names: (await indexedDB.databases()).map(database => database.name) };
  }, config);
  expect(result.project.global.title).toBe('Stored project');
  expect(result.state).toEqual({ sheet: { count: 9 } });
  expect(result.names).toContain('macrohero/room/test-room');
  expect(result.names).toContain('macrohero/room/another%2Froom');
  expect(result.names).not.toContain('macrohero');
});

test('native IndexedDB migrates local data and persists individual state writes across reloads', async ({ page }) => {
  await page.addInitScript(raw => {
    const key = 'com.sewef.macrohero/fullConfig/test-room';
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify(raw));
      localStorage.setItem('macroHero_evaluatedVariables_test-room', JSON.stringify({ sheet: { count: 9, doubled: 18 } }));
    }
  }, config);
  await page.goto('/tests/browser/fixture.html');
  await restore(page);
  await expect(page.getByRole('spinbutton', { name: 'Count', exact: true })).toHaveValue('9');
  await expect(page.locator('.mh-value-content')).toHaveText('18');
  await page.evaluate(() => {
    window.writes = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      window.writes.push({ store: this.name, name: value.name });
      return put.call(this, value, ...args);
    };
  });
  await page.getByRole('button', { name: 'Increase Count', exact: true }).click();
  await page.evaluate(() => window.harness.flushPendingChanges());
  expect(await page.evaluate(() => window.writes)).toEqual([{ store: 'state', name: 'count' }]);
  const saved = await page.evaluate(async () => {
    const db = await import('/src/persistence.js');
    return { project: await db.readProject('test-room'), state: await db.readRuntimeState('test-room'),
      backup: JSON.parse(localStorage.getItem('macroHero_evaluatedVariables_test-room')) };
  });
  expect(saved.project.pages[0].state.count).toBe(1);
  expect(saved.project.pages[0]).not.toHaveProperty('_resolved');
  expect(saved.state).toEqual({ sheet: { count: 10 } });
  expect(saved.backup.sheet.count).toBe(9);
  await page.reload();
  await restore(page);
  await expect(page.getByRole('spinbutton', { name: 'Count', exact: true })).toHaveValue('10');
  await expect(page.locator('.mh-value-content')).toHaveText('20');
});

test('two browser windows preserve separate state edits and scope renames read the current database', async ({ page, context }) => {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(async raw => {
    const { saveStoredConfig } = await import('/src/config.js');
    if (!await saveStoredConfig(raw)) throw new Error('Save failed');
  }, config);
  await restore(page);
  const second = await context.newPage();
  await second.goto('/tests/browser/fixture.html');
  await restore(second);
  await Promise.all([
    page.evaluate(async () => (await import('/src/storage.js')).updateRuntimeState(0, 'count', 7)),
    second.evaluate(async () => (await import('/src/storage.js')).updateRuntimeState(0, 'other', 9)),
  ]);
  await page.evaluate(async () => {
    await (await import('/src/persistence.js')).writeRuntimeStateChanges('another-room', { sheet: { count: 100 } });
    await (await import('/src/storage.js')).renameRuntimeStatePageScope('sheet', 'renamed');
  });
  const saved = await second.evaluate(async () => {
    const db = await import('/src/persistence.js');
    return { current: await db.readRuntimeState('test-room'), other: await db.readRuntimeState('another-room') };
  });
  expect(saved.current).toEqual({ renamed: { count: 7, other: 9 } });
  expect(saved.other).toEqual({ sheet: { count: 100 } });
});

test('unavailable IndexedDB reports a startup error without replacing the existing project', async ({ page }) => {
  await page.addInitScript(raw => {
    localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw));
    Object.defineProperty(window, 'indexedDB', { value: undefined });
  }, config);
  await page.goto('/index.html');
  await expect(page.locator('#loadingOverlay[role="alert"]')).toContainText('IndexedDB is unavailable');
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  const backup = await page.evaluate(() => JSON.parse(localStorage.getItem('com.sewef.macrohero/fullConfig/test-room')));
  expect(backup).toEqual(config);
});
