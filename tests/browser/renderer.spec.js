import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const defaultConfig = JSON.parse(readFileSync(new URL('../../public/default.json', import.meta.url), 'utf8'));
const pilotPath = new URL('../../sheets/Xalithra.json', import.meta.url);
const pilot = existsSync(pilotPath) ? JSON.parse(readFileSync(pilotPath, 'utf8')) : null;

function config(layout, state = {}, computed = {}, otherPages = []) {
  return { schemaVersion: 3, global: { state: { count: 100 }, computed: {} }, pages: [
    { id: 'sheet', label: 'Sheet', state, computed, layout }, ...otherPages,
  ] };
}

async function mount(page, raw) {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(raw => window.harness.mount(raw), raw);
}

test('Xalithra pilot: computed stats, counters, decimal steps, reset and navigation', async ({ page }) => {
  test.skip(!pilot, 'Local sheets/Xalithra.json is not included in the repository');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mount(page, pilot);
  await page.getByRole('tab', { name: 'Xalithra', exact: true }).click();
  const atk = page.locator('.mh-layout-value').filter({ has: page.locator('.mh-value-label', { hasText: /^ATK$/ }) }).locator('.mh-value-content');
  await expect(atk).toHaveText('20');
  const input = page.getByRole('spinbutton', { name: 'ATK CS', exact: true });
  await input.focus();
  await page.evaluate(() => { window.savedCounter = document.activeElement; });
  await input.fill('2');
  await expect(atk).toHaveText('28');
  expect(await input.evaluate(element => element === window.savedCounter)).toBe(true);
  await page.getByRole('button', { name: 'Increase Damage Modifier', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Damage Modifier', exact: true })).toHaveValue('1.25');
  await page.getByRole('button', { name: 'Reset CS', exact: true }).click();
  await expect(input).toHaveValue('0');
  await expect(atk).toHaveText('20');
  await expect(page.locator('.mh-matrix-button').first()).toBeVisible();
  await expect(page.locator('.mh-value-error')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Stryfe', exact: true }).click();
  await page.getByRole('tab', { name: 'Xalithra', exact: true }).click();
  await expect(input).toHaveValue('0');
  expect(errors).toEqual([]);
  await page.setViewportSize({ width: 600, height: 400 });
  await page.screenshot({ path: 'test-results/xalithra-lit.png', fullPage: true });
});

test('every page of default.json renders without missing bindings or browser errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mount(page, defaultConfig);
  for (const candidate of defaultConfig.pages) {
    await page.getByRole('tab', { name: candidate.label, exact: true }).click();
    await expect(page.locator('#content')).not.toBeEmpty();
    await expect(page.locator('.mh-value-error')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('state and computed duplicates update together while preserving DOM nodes and focus', async ({ page }) => {
  await mount(page, config([
    { type: 'row', children: [
      { type: 'counter', var: 'count', label: 'Count' },
      { type: 'counter', var: 'count', label: 'Duplicate' },
      { type: 'value', var: 'double', label: 'Double' },
    ] },
    { type: 'text', text: 'Global ${Global.count}; Page ${Page.count}' },
  ], { count: { default: 3 } }, { double: 'Page.count * 2' }));
  const input = page.getByRole('spinbutton', { name: 'Count', exact: true });
  await input.focus();
  await page.evaluate(() => { window.originalInput = document.activeElement; window.originalRow = document.querySelector('.mh-layout-row'); });
  await input.fill('7');
  await expect(page.getByRole('spinbutton', { name: 'Duplicate' })).toHaveValue('7');
  await expect(page.locator('.mh-value-content')).toHaveText('14');
  await expect(page.locator('.mh-layout-text')).toHaveText('Global 100; Page 7');
  expect(await page.evaluate(() => document.activeElement === window.originalInput && document.querySelector('.mh-layout-row') === window.originalRow)).toBe(true);
  await page.evaluate(() => window.harness.reloadCurrentPage());
  expect(await input.evaluate(element => element === window.originalInput)).toBe(true);
  await expect(input).toHaveValue('7');
  await page.evaluate(() => window.harness.variableStore.setGlobalVariablesResolved({ count: 200 }));
  await expect(page.locator('.mh-layout-text')).toHaveText('Global 200; Page 7');
});

test('text inputs preserve drafts and selection when their dynamic labels update', async ({ page }) => {
  await mount(page, config([
    { type: 'input', var: 'name', label: 'Name ${Page.count}' },
    { type: 'counter', var: 'count', label: 'Count' },
  ], { name: 'Ada', count: 1 }));
  const input = page.locator('.mh-input-field');
  await input.fill('Uncommitted draft');
  await input.evaluate(element => element.setSelectionRange(3, 8));
  await page.evaluate(() => {
    const h = window.harness;
    h.variableStore.config.pages[0]._resolved.count = 2;
    h.variableStore.setVariableResolved('count', 2, 0);
  });
  await expect(input).toHaveAccessibleName('Name 2');
  await expect(input).toHaveValue('Uncommitted draft');
  expect(await input.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([3, 8]);
  await input.blur();
  expect(await page.evaluate(() => window.harness.variableStore.getPageVariablesResolved(0).name)).toBe('Uncommitted draft');
});

test('only expressions subscribed to the changed value are rendered', async ({ page }) => {
  await mount(page, config([
    { type: 'text', id: 'first', text: 'First ${Page.first}' },
    { type: 'text', id: 'second', text: 'Second ${Page.second}' },
  ], { first: 1, second: 2 }));
  await expect(page.locator('.mh-layout-text').first()).toHaveText('First 1');
  await page.evaluate(() => {
    const Text = window.harness.ComponentRegistry.getComponent('text');
    const original = Text.prototype.render;
    window.rendered = [];
    Text.prototype.render = function () { window.rendered.push(this.item.id); return original.call(this); };
    window.harness.variableStore.setVariableResolved('first', 3, 0);
  });
  await expect(page.locator('.mh-layout-text').first()).toHaveText('First 3');
  expect(await page.evaluate(() => [...new Set(window.rendered)])).toEqual(['first']);
});

test('checkboxes, toggles, dropdown options, readonly bindings and persisted values', async ({ page }) => {
  await mount(page, config([
    { type: 'checkbox', var: 'enabled', label: 'Enabled' },
    { type: 'toggle', var: 'enabled', label: 'Switch' },
    { type: 'dropdown', var: 'choice', label: 'Choice', optionsVar: 'options' },
    { type: 'input', var: 'computed', label: 'Read only' },
    { type: 'counter', var: 'computed', label: 'Computed count' },
  ], { enabled: false, choice: 'b', options: { default: ['a', 'b', 'c'] } }, { computed: 'Page.enabled ? 1 : 0' }));
  await expect(page.getByRole('combobox', { name: 'Choice' })).toHaveValue('b');
  await page.getByRole('checkbox', { name: 'Enabled', exact: true }).check();
  await expect(page.getByRole('checkbox', { name: 'Switch', exact: true })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Switch', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: 'Enabled', exact: true })).not.toBeChecked();
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: 'Enabled', exact: true })).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Read only' })).toBeDisabled();
  await expect(page.getByRole('spinbutton', { name: 'Computed count' })).toHaveValue('1');
  await expect(page.getByRole('spinbutton', { name: 'Computed count' })).toBeDisabled();
  await page.getByRole('combobox', { name: 'Choice' }).selectOption('c');
  await page.evaluate(() => window.harness.flushPendingChanges());
  const stored = await page.evaluate(async () => (await import('/src/persistence.js')).readRuntimeState('test-room'));
  expect(stored.sheet).toMatchObject({ enabled: true, choice: 'c' });
  expect(stored.sheet).not.toHaveProperty('computed');
});

test('buttons and matrix buttons support left/right clicks and busy state', async ({ page }) => {
  await mount(page, config([
    { type: 'button', label: 'Action', onclick: ['await new Promise(r => setTimeout(r, 50)); Page.count += 1;'], onrightclick: ['Page.count += 10;'] },
    { type: 'matrix', columns: 2, buttonShape: 'rectangle', children: [
      { type: 'matrixButton', label: 'Matrix', icon: 'X', onclick: ['Page.count += 2;'], onrightclick: ['Page.count += 20;'] },
    ] },
    { type: 'value', var: 'count', label: 'Count' },
  ], { count: 0 }));
  const action = page.getByRole('button', { name: 'Action', exact: true });
  await action.click();
  await expect(action).toBeDisabled();
  await expect(page.locator('.mh-value-content')).toHaveText('1');
  await expect(action).toBeEnabled();
  await action.click({ button: 'right' });
  await expect(page.locator('.mh-value-content')).toHaveText('11');
  const matrix = page.getByRole('button', { name: 'X Matrix', exact: true });
  await matrix.click();
  await expect(page.locator('.mh-value-content')).toHaveText('13');
  await matrix.click({ button: 'right' });
  await expect(page.locator('.mh-value-content')).toHaveText('33');
  await expect(matrix).toHaveClass(/mh-matrix-button--rect/);
});

test('remote page values refresh expressions even on a page with no local declarations', async ({ page }) => {
  await mount(page, config([{ type: 'text', text: 'Remote ${Pages.other.double}' }], {}, {}, [
    { id: 'other', label: 'Other', state: { count: 3 }, computed: { double: 'Page.count * 2' }, layout: [{ type: 'counter', var: 'count', label: 'Remote count' }] },
  ]));
  await expect(page.locator('.mh-layout-text')).toHaveText('Remote 6');
  await page.evaluate(async () => {
    const h = window.harness;
    const other = h.variableStore.config.pages[1];
    other._resolved.count = 5;
    h.variableStore.setVariableResolved('count', 5, 1);
    await h.variableEngine.resolveAllPages(h.variableStore.config, {}, new Set(['other.double']));
  });
  await expect(page.locator('.mh-layout-text')).toHaveText('Remote 10');
});

test('rich text and tooltips are sanitized and retain live scoped expressions', async ({ page }) => {
  await mount(page, config([
    { type: 'text', text: '**HP ${Page.hp}** <img src=x onerror="window.xss=true">' },
    { type: 'button', label: 'Hover', onclick: ['Page.hp += 1;'], tooltip: '**HP ${Page.hp}**' },
  ], { hp: 3 }));
  await expect(page.locator('.mh-layout-text strong')).toHaveText('HP 3');
  await expect(page.locator('.mh-layout-text img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Hover' }).hover();
  await expect(page.locator('#mh-tooltip strong')).toHaveText('HP 3');
  await page.getByRole('button', { name: 'Hover' }).click();
  await expect(page.locator('.mh-layout-text strong')).toHaveText('HP 4');
  await page.mouse.move(0, 0);
  await page.getByRole('button', { name: 'Hover' }).hover();
  await expect(page.locator('#mh-tooltip strong')).toHaveText('HP 4');
  expect(await page.evaluate(() => window.xss)).toBeUndefined();
});

test('navigation and teardown release subscriptions and tooltip owners', async ({ page }) => {
  await mount(page, config([{ type: 'counter', var: 'count', label: 'Count', tooltip: 'Count' }], { count: 3 }, {}, [
    { id: 'other', label: 'Other', state: {}, computed: {}, layout: [{ type: 'text', text: 'Static' }] },
  ]));
  for (let index = 0; index < 5; index++) {
    await page.getByRole('tab', { name: 'Other', exact: true }).click();
    await page.getByRole('tab', { name: 'Sheet', exact: true }).click();
  }
  expect(await page.evaluate(() => window.harness.eventBus.listeners.get('store:variableResolved')?.size)).toBe(1);
  await page.locator('.mh-layout-counter').hover();
  await expect(page.locator('#mh-tooltip')).toBeVisible();
  await page.evaluate(() => window.harness.disposeUI());
  await expect(page.locator('#content')).toBeEmpty();
  await expect(page.locator('#mh-tooltip')).toHaveCount(0);
  expect(await page.evaluate(() => window.harness.eventBus.listeners.get('store:variableResolved')?.size || 0)).toBe(0);
});

for (const mixed of [false, true]) {
test(`stale async labels cannot overwrite newer values or update disposed DOM (mixed: ${mixed})`, async ({ page }) => {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(async mixed => {
    window.pendingLabels = [];
    window.harness.integrations.GoogleSheets.getValue = count => new Promise(resolve => window.pendingLabels.push({ count, resolve }));
    await window.harness.mount({ schemaVersion: 3, global: {}, pages: [{
      id: 'sheet', label: 'Sheet', state: { count: 1 }, computed: {},
      layout: [{ type: 'text', text: mixed ? '${Page.count}: ${GoogleSheets.getValue(Page.count)}' : '${GoogleSheets.getValue(Page.count)}' }],
    }] });
  }, mixed);
  await expect.poll(() => page.evaluate(() => window.pendingLabels.length)).toBe(1);
  await page.evaluate(() => window.harness.variableStore.setVariableResolved('count', 2, 0));
  await expect.poll(() => page.evaluate(() => window.pendingLabels.length)).toBe(2);
  await page.evaluate(() => window.pendingLabels[1].resolve('New'));
  await expect(page.locator('.mh-layout-text')).toHaveText(mixed ? '2: New' : 'New');
  await page.evaluate(() => window.pendingLabels[0].resolve('Old'));
  await expect(page.locator('.mh-layout-text')).toHaveText(mixed ? '2: New' : 'New');
  await page.evaluate(() => window.harness.variableStore.setVariableResolved('count', 3, 0));
  await expect.poll(() => page.evaluate(() => window.pendingLabels.length)).toBe(3);
  await page.evaluate(() => {
    window.harness.disposeUI();
    window.pendingLabels[2].resolve('Disposed');
  });
  await expect(page.locator('#content')).toBeEmpty();
});
}

test('changing config updates tab labels and handlers even when page count is unchanged', async ({ page }) => {
  await mount(page, config([{ type: 'text', text: 'Before' }]));
  await page.evaluate(async () => {
    const h = window.harness;
    const next = structuredClone(h.variableStore.config);
    next.pages[0].label = 'Renamed';
    next.pages[0].layout = [{ type: 'button', label: 'New action', onclick: ['Page.count += 2;'] }, { type: 'value', var: 'count', label: 'Count' }];
    next.pages[0].state = { count: 1 };
    delete next.pages[0]._resolved;
    await h.updateConfig(next);
  });
  await expect(page.getByRole('tab', { name: 'Renamed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New action' }).click();
  await expect(page.locator('.mh-value-content')).toHaveText('3');
});

test('shared field CSS handles stacks, themes, custom dividers and matrix icons', async ({ page }) => {
  await mount(page, config([
    { type: 'stack', border: true, children: [
      { type: 'input', var: 'name', label: 'Name' },
      { type: 'counter', var: 'count', label: 'Count' },
      { type: 'value', var: 'count', label: 'Value' },
    ] },
    { type: 'divider', style: 'dashed', height: '2px', color: '#ff0000', margin: '12px 0' },
    { type: 'matrix', columns: 3, children: [
      { type: 'matrixButton', label: 'Icon', icon: '/vite.svg', onclick: ['Page.count += 1;'] },
    ] },
    { type: 'button', label: 'Tooltip', tooltip: 'Themed tooltip', onclick: ['Page.count += 1;'] },
  ], { name: 'Ada', count: 3 }));
  for (const width of [320, 800]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(page.locator('.mh-layout-stack > .mh-layout-input')).toHaveCSS('flex-direction', 'column');
    await expect(page.locator('.mh-layout-stack > .mh-layout-value')).toHaveCSS('display', 'grid');
    await expect(page.locator('.mh-layout-divider')).toHaveCSS('border-top-style', 'dashed');
    await expect(page.locator('.mh-layout-divider')).toHaveCSS('border-top-width', '2px');
    const icon = await page.locator('.mh-matrix-icon-img').boundingBox();
    expect(icon.width).toBeLessThanOrEqual(20);
    expect(icon.height).toBeLessThanOrEqual(20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const light of [false, true]) {
      await page.evaluate(light => document.documentElement.classList.toggle('light-mode', light), light);
      await expect(page.locator('.mh-input-field')).toHaveCSS('color', light ? 'rgb(24, 32, 45)' : 'rgb(244, 245, 247)');
      await page.getByRole('button', { name: 'Tooltip', exact: true }).hover();
      await expect(page.locator('#mh-tooltip')).toHaveCSS('color', light ? 'rgb(24, 32, 45)' : 'rgb(244, 245, 247)');
      await page.mouse.move(0, 0);
    }
  }
});

test('counter changes evaluate local and remote dependencies once through the shared graph', async ({ page }) => {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(async () => {
    window.computedCalls = 0;
    window.harness.integrations.GoogleSheets.getValue = async count => { window.computedCalls++; return count * 2; };
    await window.harness.mount({ schemaVersion: 3, global: {}, pages: [
      { id: 'sheet', label: 'Sheet', state: { count: 3 }, computed: { doubled: 'GoogleSheets.getValue(Page.count)' }, layout: [
        { type: 'counter', var: 'count', label: 'Count' },
        { type: 'value', var: 'doubled', label: 'Double' },
        { type: 'text', text: 'Remote ${Pages.other.total}' },
      ] },
      { id: 'other', label: 'Other', state: {}, computed: { total: 'Pages.sheet.doubled + 1' }, layout: [] },
    ] });
  });
  await expect(page.locator('.mh-value-content')).toHaveText('6');
  await expect(page.locator('.mh-layout-text')).toHaveText('Remote 7');
  await page.evaluate(() => { window.computedCalls = 0; });
  await page.getByRole('spinbutton', { name: 'Count', exact: true }).fill('5');
  await expect(page.locator('.mh-value-content')).toHaveText('10');
  await expect(page.locator('.mh-layout-text')).toHaveText('Remote 11');
  expect(await page.evaluate(() => window.computedCalls)).toBe(1);
});

test('titles, rich text and tooltips evaluate every sync and async interpolation consistently', async ({ page }) => {
  const source = 'HP ${Page.hp}/${Page.max}; sheet ${GoogleSheets.getValue("s", "t", "R9")}; async ${await Promise.resolve(Global.count)}; nested ${({ value: `${Pages.other.bonus}}` }).value}';
  await mount(page, config([
    { type: 'title', text: source },
    { type: 'text', text: `**${source}**` },
    { type: 'button', label: 'Details', tooltip: source, onclick: ['void 0;'] },
  ], { hp: 4, max: 10 }, {}, [{ id: 'other', state: { bonus: 2 }, layout: [] }]));
  const expected = 'HP 4/10; sheet 3; async 100; nested 2}';
  await expect(page.locator('.mh-layout-title')).toHaveText(expected);
  await expect(page.locator('.mh-layout-text strong')).toHaveText(expected);
  await page.getByRole('button', { name: 'Details', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText(expected);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    const store = window.harness.variableStore;
    store.setVariableResolved('max', 20, 0);
    store.setVariableResolved('bonus', 7, 1);
  });
  const updated = 'HP 4/20; sheet 3; async 100; nested 7}';
  await expect(page.locator('.mh-layout-title')).toHaveText(updated);
  await expect(page.locator('.mh-layout-text strong')).toHaveText(updated);
  await page.getByRole('button', { name: 'Details', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText(updated);
});

test('display results preserve zero and false and report failed expressions', async ({ page }) => {
  await mount(page, config([
    { type: 'title', text: '${0}/${false}/${null}/${undefined}' },
    { type: 'text', text: 'Broken ${await Promise.reject(new Error("display failed"))}; ${Page.hp}' },
    { type: 'button', label: 'Broken tooltip', tooltip: 'Broken ${missingDisplayValue}', onclick: ['void 0;'] },
  ], { hp: 4 }));
  await expect(page.locator('.mh-layout-title')).toHaveText('0/false//');
  await expect(page.locator('.mh-layout-text')).toHaveText('Unavailable');
  await expect(page.locator('.mh-layout-text')).toHaveAttribute('title', /display failed/);
  await page.getByRole('button', { name: 'Broken tooltip', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Unavailable');
});

test('pending tooltip evaluations cannot reclaim ownership after leaving or disposal', async ({ page }) => {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(async () => {
    window.pendingTooltips = [];
    window.harness.integrations.GoogleSheets.getValue = () => new Promise(resolve => window.pendingTooltips.push(resolve));
    await window.harness.mount({ schemaVersion: 3, global: {}, pages: [{ id: 'sheet', layout: [
      { type: 'button', label: 'Slow', tooltip: 'Value ${GoogleSheets.getValue()}', onclick: ['void 0;'] },
      { type: 'button', label: 'Fast', tooltip: 'Current tooltip', onclick: ['void 0;'] },
    ] }] });
  });
  await page.getByRole('button', { name: 'Slow', exact: true }).hover();
  await expect.poll(() => page.evaluate(() => window.pendingTooltips.length)).toBe(1);
  await page.getByRole('button', { name: 'Fast', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Current tooltip');
  await page.evaluate(() => window.pendingTooltips[0]('Old'));
  await expect(page.getByRole('tooltip')).toHaveText('Current tooltip');
  await page.getByRole('button', { name: 'Slow', exact: true }).hover();
  await expect.poll(() => page.evaluate(() => window.pendingTooltips.length)).toBe(2);
  await page.evaluate(() => {
    window.harness.disposeUI();
    window.pendingTooltips[1]('Disposed');
  });
  await expect(page.locator('#mh-tooltip')).toHaveCount(0);
});

test('tooltip ownership returns to a parent and interpolations handle nested objects', async ({ page }) => {
  await mount(page, config([
    { type: 'stack', border: true, tooltip: 'Parent tooltip', children: [
      { type: 'button', label: 'Child', tooltip: '${({ value: Page.count }).value}', onclick: ['Page.count += 1;'] },
    ] },
  ], { count: 3 }));
  const stack = page.locator('.mh-layout-stack');
  await stack.hover({ position: { x: 1, y: 1 } });
  await expect(page.locator('#mh-tooltip')).toHaveText('Parent tooltip');
  await page.getByRole('button', { name: 'Child', exact: true }).hover();
  await expect(page.locator('#mh-tooltip')).toHaveText('3');
  await stack.hover({ position: { x: 1, y: 1 } });
  await expect(page.locator('#mh-tooltip')).toHaveText('Parent tooltip');
});
