import { test, expect } from '@playwright/test';

async function mount(page, raw) {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(raw => window.harness.mount(raw), raw);
}

test('colors resolve computed variables and react to local, global and remote changes', async ({ page }) => {
  await mount(page, { schemaVersion: 3, global: { state: { border: '#0000ff' } }, pages: [
    { id: 'sheet', state: { hp: 4 }, computed: { tint: 'Page.hp > 0 ? "#ffffff" : "#000000"' }, layout: [
      { type: 'title', text: 'Health', color: '${Page.tint}' },
      { type: 'divider', color: '${Pages.theme.accent}' },
      { type: 'matrix', children: [
        { type: 'matrixButton', label: 'Action', color: '${Page.tint}', borderColor: '${Global.border}', onclick: ['void 0;'] },
      ] },
      { type: 'button', label: 'Damage', color: '${Page.hp > 0 ? "#00ff00" : "#ff0000"}', onclick: ['Page.hp = 0;'] },
    ] },
    { id: 'theme', state: {}, computed: { accent: '"#ff0000"' }, layout: [] },
  ] });
  const action = page.getByRole('button', { name: 'Action', exact: true });
  await expect(action).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(action).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(action).toHaveCSS('outline-color', 'rgb(0, 0, 255)');
  await expect(page.locator('.mh-layout-divider')).toHaveCSS('border-top-color', 'rgb(255, 0, 0)');
  await expect(page.locator('.mh-layout-title')).toHaveCSS('--mh-accent', '#ffffff');
  await page.getByRole('button', { name: 'Damage', exact: true }).click();
  await expect(action).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(action).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(page.locator('.mh-layout-title')).toHaveCSS('--mh-accent', '#000000');
  await expect(page.getByRole('button', { name: 'Damage', exact: true })).toHaveCSS('--mh-accent', '#ff0000');
  await page.evaluate(() => {
    const store = window.harness.variableStore;
    store.setGlobalVariableResolved('border', '#ffff00');
    store.setVariableResolved('accent', '#00ff00', 1);
  });
  await expect(action).toHaveCSS('outline-color', 'rgb(255, 255, 0)');
  await expect(page.locator('.mh-layout-divider')).toHaveCSS('border-top-color', 'rgb(0, 255, 0)');
});

test('async colors ignore stale results and invalid colors restore the default', async ({ page }) => {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(async () => {
    window.pendingColors = [];
    window.harness.integrations.GoogleSheets.getValue = key => new Promise(resolve => window.pendingColors.push({ key, resolve }));
    await window.harness.mount({ schemaVersion: 3, global: {}, pages: [{ id: 'sheet', state: { key: 1 }, layout: [
      { type: 'button', label: 'Dynamic', color: '${GoogleSheets.getValue(Page.key)}', onclick: ['void 0;'] },
    ] }] });
  });
  const button = page.getByRole('button', { name: 'Dynamic', exact: true });
  await expect.poll(() => page.evaluate(() => window.pendingColors.length)).toBe(1);
  expect(await button.evaluate(element => element.style.getPropertyValue('--mh-accent'))).toBe('');
  await page.evaluate(() => window.harness.variableStore.setVariableResolved('key', 2, 0));
  await expect.poll(() => page.evaluate(() => window.pendingColors.length)).toBe(2);
  await page.evaluate(() => window.pendingColors[1].resolve('#ff0000'));
  await expect(button).toHaveCSS('--mh-accent', '#ff0000');
  await page.evaluate(() => window.pendingColors[0].resolve('#0000ff'));
  await expect(button).toHaveCSS('--mh-accent', '#ff0000');
  await page.evaluate(() => window.harness.variableStore.setVariableResolved('key', 3, 0));
  await expect.poll(() => page.evaluate(() => window.pendingColors.length)).toBe(3);
  await page.evaluate(() => window.pendingColors[2].resolve('not-a-color'));
  await expect.poll(() => button.evaluate(element => element.style.getPropertyValue('--mh-accent'))).toBe('');
});

test('Studio accepts and saves color expressions with quotes and nested JavaScript', async ({ page }) => {
  const expression = '${({ color: Page.hp > 0 ? "#22c55e" : "#ef4444" }).color}';
  const raw = { schemaVersion: 3, global: {}, pages: [{ id: 'sheet', label: 'Sheet', state: { hp: 4 }, layout: [
    { type: 'matrix', children: [{ type: 'matrixButton', label: 'Action', color: '#ffffff', borderColor: '#000000', onclick: ['void 0;'] }] },
  ] }] };
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  await page.locator('#pagePreview [data-preview-path="0.0"]').click();
  const color = page.locator('[data-color-code="color"]');
  const border = page.locator('[data-color-code="borderColor"]');
  await color.fill(expression);
  await border.fill('${Page.hp > 0 ? "blue" : "red"}');
  await expect(color).not.toHaveClass(/invalid/);
  await expect(border).not.toHaveClass(/invalid/);
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => (await import('/src/persistence.js')).readProject('test-room'));
  expect(saved.pages[0].layout[0].children[0].color).toBe(expression);
  expect(saved.pages[0].layout[0].children[0].borderColor).toBe('${Page.hp > 0 ? "blue" : "red"}');
});
