import { test, expect } from '@playwright/test';

const config = {
  schemaVersion: 3,
  global: { title: 'My sheet' },
  pages: [
    { id: 'stats', label: 'Stats', state: { hp: 4 }, layout: [
      { type: 'button', label: 'Combat mode', onclick: [
        'MacroHero.setTitle("Battle sheet");',
        'MacroHero.setPageTitle("combat", "Battle");',
        'await MacroHero.setPage("combat");',
        'Page.hp += 1;',
      ] },
      { type: 'button', label: 'Invalid page', onclick: ['await MacroHero.setPage("missing");'] },
      { type: 'value', var: 'hp', label: 'HP' },
    ] },
    { id: 'combat', title: 'Combat', state: { hp: 20 }, computed: { total: 'Page.hp * 2' }, layout: [
      { type: 'value', var: 'total', label: 'Total' },
    ] },
  ],
};

async function mount(page, raw = config) {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(raw => window.harness.mount(raw), raw);
  await expect(page.locator('.mh-title')).toHaveText(raw.global.title);
}

test('MacroHero actions navigate and rename the sheet without changing the saved project', async ({ page }) => {
  await mount(page);
  const before = await page.evaluate(async () => {
    const { writeProject, readProject } = await import('/src/persistence.js');
    await writeProject('test-room', window.harness.variableStore.config);
    return await readProject('test-room');
  });
  await page.getByRole('button', { name: 'Combat mode', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Battle', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.mh-title')).toHaveText('Battle sheet');
  await expect(page.locator('.mh-value-content')).toHaveText('40');
  expect(await page.evaluate(() => {
    const api = window.harness.integrations.MacroHero;
    return { page: api.getPage(), title: api.getTitle(), tab: api.getPageTitle('combat'), pages: api.getPages() };
  })).toEqual({ page: 'combat', title: 'Battle sheet', tab: 'Battle', pages: [
    { id: 'stats', title: 'Stats' }, { id: 'combat', title: 'Battle' },
  ] });
  await page.getByRole('tab', { name: 'Stats', exact: true }).click();
  await expect(page.locator('.mh-value-content')).toHaveText('5');
  await page.getByRole('button', { name: 'Refresh values', exact: true }).click();
  await expect(page.locator('.mh-title')).toHaveText('Battle sheet');
  expect(await page.evaluate(async () => {
    const h = window.harness;
    const { prepareConfigForSave } = await import('/src/configSchema.js');
    const { readProject } = await import('/src/persistence.js');
    const pages = h.integrations.MacroHero.getPages();
    pages[0].title = 'Mutated copy';
    return { memory: prepareConfigForSave(h.variableStore.config), stored: await readProject('test-room') };
  })).toEqual({ memory: before, stored: before });
  // Reopening the project clears the local overrides while retaining state.
  await page.evaluate(() => window.harness.mount(window.harness.variableStore.config));
  await expect(page.locator('.mh-title')).toHaveText('My sheet');
  await expect(page.getByRole('tab', { name: 'Combat', exact: true })).toBeVisible();
});

test('MacroHero navigation is awaitable and selecting the active page preserves its DOM', async ({ page }) => {
  await mount(page);
  const result = await page.evaluate(async () => {
    const h = window.harness;
    const api = h.integrations.MacroHero;
    const first = document.querySelector('#content').firstElementChild;
    const sameId = await api.setPage('stats');
    const sameNode = first === document.querySelector('#content').firstElementChild;
    const nextId = await api.setPage('combat');
    // The expression engine exposes the same namespace as action scripts.
    const expression = await h.variableEngine.evaluateExpression('MacroHero.getTitle()', {}, {}, { throwErrors: true });
    return { sameId, sameNode, nextId, value: h.variableStore.getPageVariablesResolved(1).total, expression };
  });
  expect(result).toEqual({ sameId: 'stats', sameNode: true, nextId: 'combat', value: 40, expression: 'My sheet' });
});

test('MacroHero validates arguments and reports unavailable runtime without changing the UI', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Invalid page', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Invalid page', exact: true })).toHaveAttribute('data-state', 'error');
  await expect(page.getByRole('tab', { name: 'Stats', exact: true })).toHaveAttribute('aria-selected', 'true');
  const errors = await page.evaluate(async () => {
    const api = window.harness.integrations.MacroHero;
    const messages = [];
    for (const call of [
      () => api.setTitle(null), () => api.setPageTitle('combat', 5),
      () => api.setPage(0), () => api.getPageTitle('missing'),
    ]) {
      try { await call(); } catch (error) { messages.push(error.message); }
    }
    window.harness.disposeUI();
    for (const call of [() => api.getPage(), () => api.setTitle('Late'), () => api.setPage('stats')]) {
      try { await call(); } catch (error) { messages.push(error.message); }
    }
    return messages;
  });
  expect(errors).toEqual([
    'MacroHero: title must be a string', 'MacroHero: title must be a string',
    'MacroHero: unknown page ID 0', 'MacroHero: unknown page ID missing',
    'MacroHero: no active sheet', 'MacroHero: no active sheet', 'MacroHero: no active sheet',
  ]);
});

test('MacroHero handles an empty sheet, empty titles and configuration replacement', async ({ page }) => {
  await mount(page, { schemaVersion: 3, global: { title: 'Empty sheet' }, pages: [] });
  expect(await page.evaluate(() => {
    const api = window.harness.integrations.MacroHero;
    api.setTitle('');
    return { page: api.getPage(), pages: api.getPages(), title: api.getTitle() };
  })).toEqual({ page: null, pages: [], title: '' });
  await expect(page.locator('.mh-title')).toBeEmpty();
  await page.evaluate(config => window.harness.updateConfig(config), config);
  await expect(page.locator('.mh-title')).toHaveText('My sheet');
  await page.evaluate(() => window.harness.integrations.MacroHero.setPageTitle('stats', ''));
  await expect(page.locator('#mh-tab-stats')).toHaveText('');
  expect(await page.evaluate(() => window.harness.integrations.MacroHero.getPage())).toBe('stats');
});
