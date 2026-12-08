import { test, expect } from '@playwright/test';

const project = {
  schemaVersion: 3,
  global: { title: 'Workspace', state: { count: 1, other: 2 }, computed: {} },
  pages: [{ id: 'first', label: 'First', state: { count: 0 }, computed: {}, layout: [] }],
};

async function mount(page, raw = project) {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  await page.evaluate(raw => window.harness.mount(raw), raw);
}

async function studio(page) {
  await page.addInitScript(raw => {
    localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw));
  }, project);
  await page.goto('/configModal.html');
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  await expect(page.locator('#projectSettingsNav')).toBeVisible();
}

test('scrollbars follow the theme in the workspace and Studio', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = Array.from({ length: 40 }, (_, index) => ({ type: 'text', text: `Line ${index}` }));
  await mount(page, raw);
  const content = page.locator('#content');
  const dark = await content.evaluate(element => {
    element.scrollTop = 100;
    return { color: getComputedStyle(element).scrollbarColor, width: getComputedStyle(element).scrollbarWidth,
      scrollTop: element.scrollTop, rootOverflow: getComputedStyle(document.documentElement).overflowY };
  });
  expect(dark.width).toBe('thin');
  expect(dark.color).not.toBe('auto');
  expect(dark.scrollTop).toBeGreaterThan(0);
  expect(dark.rootOverflow).toBe('hidden');
  const light = await content.evaluate(element => {
    document.documentElement.classList.add('light-mode');
    return getComputedStyle(element).scrollbarColor;
  });
  expect(light).not.toBe(dark.color);

  await studio(page);
  const sidebar = page.locator('.editor-sidebar .sidebar-body').first();
  const studioDark = await sidebar.evaluate(element => ({ color: getComputedStyle(element).scrollbarColor, width: getComputedStyle(element).scrollbarWidth }));
  expect(studioDark.width).toBe('thin');
  expect(studioDark.color).not.toBe('auto');
  const studioLight = await sidebar.evaluate(element => {
    document.documentElement.classList.add('mh-light');
    return getComputedStyle(element).scrollbarColor;
  });
  expect(studioLight).not.toBe(studioDark.color);
});

test('tabs support keyboard navigation and preserve each page scroll with settings accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 400 });
  const raw = structuredClone(project);
  raw.pages[0].layout = Array.from({ length: 40 }, (_, i) => ({ type: 'text', text: `Line ${i}` }));
  raw.pages.push({ id: 'second', label: 'Second', state: {}, computed: {}, layout: [] });
  await mount(page, raw);
  const first = page.getByRole('tab', { name: 'First', exact: true });
  await page.locator('#content').evaluate(el => { el.scrollTop = 500; });
  const offset = await page.locator('#content').evaluate(el => el.scrollTop);
  expect(offset).toBeGreaterThan(0);
  await first.focus();
  await first.press('ArrowRight');
  const second = page.getByRole('tab', { name: 'Second', exact: true });
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveAccessibleName('Second');
  await expect(page.getByText('This page is empty')).toBeVisible();
  await second.press('Home');
  await expect(first).toHaveAttribute('tabindex', '0');
  await expect.poll(() => page.locator('#content').evaluate(el => el.scrollTop)).toBe(offset);
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  expect(await page.evaluate(() => window.settingsOpened)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('loading, empty, zero, false and failed values remain distinct and refresh reports failure', async ({ page }) => {
  await mount(page);
  await page.evaluate(async () => {
    window.harness.integrations.GoogleSheets.getValue = () => new Promise(resolve => { window.completeValue = resolve; });
    await window.harness.mount({ schemaVersion: 3, global: {}, pages: [{
      id: 'first', label: 'First', state: { zero: 0, flag: false },
      computed: { remote: 'GoogleSheets.getValue()', broken: 'unknownFunction()' },
      layout: ['zero', 'flag', 'remote', 'broken'].map(name => ({ type: 'value', var: name, label: name })),
    }] });
  });
  await expect(page.locator('.mh-value-content').nth(0)).toHaveText('0');
  await expect(page.locator('.mh-value-content').nth(1)).toHaveText('false');
  await expect(page.locator('.mh-layout-value').nth(2)).toHaveAttribute('data-status', 'loading');
  await page.evaluate(() => window.completeValue(null));
  await expect(page.locator('.mh-value-content').nth(2)).toHaveText('No data');
  await expect(page.locator('[data-status="error"]')).toContainText('Unavailable');
  await page.evaluate(() => { window.harness.integrations.GoogleSheets.getValue = async () => 4; });
  await page.getByRole('button', { name: 'Refresh values', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Refresh values', exact: true })).toHaveAttribute('title', /unknownFunction/);
  await expect(page.getByRole('button', { name: 'Refresh values', exact: true })).toBeEnabled();
  await expect(page.locator('.mh-value-content').nth(2)).toHaveText('4');
});

test('returning to a page keeps cached values until the refresh completes and still reports failures', async ({ page }) => {
  await mount(page);
  await page.evaluate(async () => {
    window.reads = [];
    window.harness.integrations.GoogleSheets.getValue = key => new Promise((resolve, reject) => window.reads.push({ key, resolve, reject }));
    await window.harness.mount({ schemaVersion: 3, global: {}, pages: [
      { id: 'first', label: 'First', state: {}, computed: {
        first: 'GoogleSheets.getValue("first")', second: 'GoogleSheets.getValue("second")',
      }, layout: ['first', 'second'].map(varName => ({ type: 'value', var: varName, label: varName })) },
      { id: 'other', label: 'Other', layout: [] },
    ] });
  });
  const values = page.locator('.mh-value-content');
  const first = page.locator('.mh-layout-value').first();
  const waitReads = count => expect.poll(() => page.evaluate(() => window.reads.length)).toBe(count);
  const complete = (index, value) => page.evaluate(({ index, value }) => window.reads[index].resolve(value), { index, value });
  await waitReads(1);
  await expect(page.locator('[data-status="loading"]')).toHaveCount(2);
  await complete(0, 10);
  await waitReads(2);
  await expect(first).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('[data-status="loading"]')).toHaveCount(2);
  await complete(1, 20);
  await expect(values).toHaveText(['10', '20']);
  await page.getByRole('tab', { name: 'Other', exact: true }).click();
  await page.getByRole('tab', { name: 'First', exact: true }).click();
  await waitReads(3);
  await expect(first).toHaveAttribute('aria-busy', 'true');
  await expect(values).toHaveText(['10', '20']);
  await expect(page.locator('[data-status="loading"]')).toHaveCount(0);
  await complete(2, 30);
  await waitReads(4);
  await expect(values).toHaveText(['10', '20']);
  await expect(page.locator('[data-status="refreshing"]')).toHaveCount(2);
  await complete(3, 40);
  await expect(values).toHaveText(['30', '40']);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.evaluate(() => { window.refreshPromise = window.harness.reloadCurrentPage(); });
  await waitReads(5);
  await page.evaluate(() => window.reads[4].reject(new Error('Service unavailable')));
  await waitReads(6);
  await complete(5, 50);
  await page.evaluate(() => window.refreshPromise);
  await expect(values).toHaveText(['Unavailable', '50']);
  await expect(first).toHaveAttribute('data-status', 'error');
  await expect(page.getByRole('button', { name: 'Refresh values', exact: true })).toHaveAttribute('title', /Service unavailable/);

  await page.evaluate(() => { window.refreshPromise = window.harness.reloadCurrentPage(); });
  await waitReads(7);
  await expect(first).toHaveAttribute('data-status', 'loading');
  await expect(values.last()).toHaveText('50');
  await complete(6, 60);
  await waitReads(8);
  await complete(7, 70);
  await page.evaluate(() => window.refreshPromise);
  await expect(values).toHaveText(['60', '70']);
});

test('value heights remain stable through loading, resolution and refresh in each layout', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].computed = { remote: 'GoogleSheets.getValue()' };
  const value = { type: 'value', var: 'remote', label: 'Remote' };
  raw.pages[0].layout = [value,
    { type: 'row', children: [value, { type: 'value', var: 'count', label: 'Local' }] },
    { type: 'stack', children: [value] },
    { type: 'text', text: 'Following content' },
  ];
  const geometry = () => page.locator('.mh-layout-value, .mh-value-content, .mh-layout-text').evaluateAll(nodes => nodes.map(node => {
    const { y, height } = node.getBoundingClientRect();
    return { y, height };
  }));
  for (const width of [320, 600]) {
    await page.setViewportSize({ width, height: 800 });
    await mount(page);
    await page.evaluate(async raw => {
      window.harness.integrations.GoogleSheets.getValue = () => new Promise(resolve => { window.completeValue = resolve; });
      await window.harness.mount(raw);
    }, raw);
    await expect(page.locator('[data-status="loading"]')).toHaveCount(3);
    await page.waitForFunction(() => window.completeValue);
    const initial = await geometry();
    for (const result of [123456, 0, false, null, undefined, '']) {
      if (result !== 123456) {
        await page.evaluate(() => { window.refreshPromise = window.harness.reloadCurrentPage(); });
        await expect(page.locator('[data-status="refreshing"]')).toHaveCount(3);
        await expect(page.locator('[data-status="loading"]')).toHaveCount(0);
        expect(await geometry()).toEqual(initial);
      }
      await page.evaluate(result => window.completeValue(result), result);
      await page.evaluate(() => window.refreshPromise);
      await expect(page.locator('[data-status="loading"]')).toHaveCount(0);
      await expect(page.locator('[data-status="refreshing"]')).toHaveCount(0);
      await expect(page.locator('.mh-layout-value').filter({ has: page.locator('.mh-value-label', { hasText: /^Remote$/ }) }).locator('.mh-value-content'))
        .toHaveText(Array(3).fill(result == null || result === '' ? 'No data' : String(result)));
      expect(await geometry()).toEqual(initial);
    }
  }
});

test('common controls use compact heights while longer content can grow', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].state = { count: 0, choice: 'One', flag: true, name: 'Ada' };
  raw.pages[0].layout = [
    { type: 'value', var: 'count', label: 'Count' },
    { type: 'counter', var: 'count', label: 'Counter' },
    { type: 'input', var: 'name', label: 'Name' },
    { type: 'dropdown', var: 'choice', label: 'Choice', options: ['One', 'Two'] },
    { type: 'checkbox', var: 'flag', label: 'Enabled' },
    { type: 'toggle', var: 'flag', label: 'Toggle' },
    { type: 'button', label: 'Action', onclick: ['Page.count += 1;'] },
    { type: 'matrix', columns: 2, children: [{ type: 'matrixButton', label: 'Matrix', onclick: ['Page.count += 1;'] }] },
    { type: 'stack', children: [
      { type: 'value', var: 'count', label: 'Count' },
      { type: 'counter', var: 'count', label: 'Counter' },
      { type: 'input', var: 'name', label: 'Name' },
    ] },
  ];
  await mount(page, raw);
  for (const width of [320, 600]) {
    await page.setViewportSize({ width, height: 800 });
    for (const control of await page.locator('.mh-field-input, .mh-counter-btn, .mh-action, .mh-choice').all()) {
      expect((await control.boundingBox()).height).toBeLessThanOrEqual(30);
    }
    for (const field of await page.locator('#content > .mh-layout-counter, #content > .mh-layout-input, #content > .mh-layout-dropdown').all()) {
      expect((await field.boundingBox()).height).toBeLessThanOrEqual(52);
    }
    expect((await page.locator('#content > .mh-layout-value').boundingBox()).height).toBeLessThanOrEqual(41);
    for (const field of await page.locator('.mh-layout-stack > .mh-control').all()) {
      expect((await field.boundingBox()).height).toBeLessThanOrEqual(36);
    }
  }
  await page.evaluate(() => {
    const button = document.querySelector('.mh-layout-button');
    button.style.width = '100px';
    button.textContent = 'A longer label that spans several lines and stays readable';
  });
  const button = page.locator('.mh-layout-button');
  expect((await button.boundingBox()).height).toBeGreaterThan(30);
  expect(await button.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
});

test('actions show progress and errors, and tooltips are available from the keyboard', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'button', label: 'Run', tooltip: 'Run the command', onclick: ['await GoogleSheets.getValue();'] },
    { type: 'button', label: 'Fail', variant: 'danger', onclick: ['throw new Error("Service unavailable");'] },
    { type: 'button', label: 'No command' },
  ];
  await mount(page, raw);
  await page.evaluate(() => { window.harness.integrations.GoogleSheets.getValue = () => new Promise(resolve => { window.completeAction = resolve; }); });
  const run = page.getByRole('button', { name: 'Run', exact: true });
  await run.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Run the command');
  await expect(run).toHaveAttribute('aria-describedby', 'mh-tooltip');
  await run.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await run.click();
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#uiFeedback')).toHaveCount(0);
  await page.evaluate(() => window.completeAction(1));
  await expect(run).toBeEnabled();
  await expect(page.locator('#uiFeedback')).toHaveCount(0);
  await page.getByRole('button', { name: 'Fail', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fail', exact: true })).toHaveAttribute('data-state', 'error');
  await expect(page.getByRole('button', { name: 'Fail', exact: true })).toHaveAttribute('title', /Service unavailable/);
  await expect(page.getByRole('button', { name: 'No command', exact: true })).toBeDisabled();
  await expect(page.locator('#uiFeedback')).toHaveCount(0);
});

test('empty projects offer a direct route to settings', async ({ page }) => {
  await mount(page, { schemaVersion: 3, global: {}, pages: [] });
  await expect(page.getByText('Your workspace is empty')).toBeVisible();
  await page.locator('#content').getByRole('button', { name: 'Open settings' }).click();
  expect(await page.evaluate(() => window.settingsOpened)).toBe(true);
});

test('dense rows and matrices preserve their configured columns in compact windows', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    ...['value', 'counter', 'button'].map(type => ({ type: 'row', children:
      Array.from({ length: 5 }, (_, i) => ({ type, var: 'count', label: `${type} ${i}`, onclick: ['Page.count += 1;'] })),
    })),
    { type: 'matrix', columns: 8, children: Array.from({ length: 16 }, (_, i) => ({ type: 'matrixButton', label: String(i + 1), onclick: ['Page.count += 1;'] })) },
    { type: 'row', children: [
      { type: 'stack', children: [{ type: 'input', var: 'count', label: 'Count' }] },
      { type: 'matrix', flex: 2, columns: 3, children: Array.from({ length: 3 }, (_, i) => ({ type: 'matrixButton', label: String(i + 1), onclick: ['Page.count += 1;'] })) },
    ] },
  ];
  await mount(page, raw);
  for (const width of [320, 400, 600]) {
    await page.setViewportSize({ width, height: 800 });
    for (const row of await page.locator('.mh-layout-row').all()) {
      const bounds = await row.evaluate(el => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right, children: [...el.children].map(child => {
          const { top, left, right } = child.getBoundingClientRect();
          return { top, left, right };
        }) };
      });
      const tops = bounds.children.map(child => child.top);
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(4);
      for (const child of bounds.children) {
        expect(child.left).toBeGreaterThanOrEqual(bounds.left - 1);
        expect(child.right).toBeLessThanOrEqual(bounds.right + 1);
      }
    }
    const buttons = await page.locator('#content > .mh-layout-matrix > button').evaluateAll(nodes => nodes.map(node => ({ top: node.offsetTop, left: node.offsetLeft })));
    expect(new Set(buttons.slice(0, 8).map(button => button.top)).size).toBe(1);
    expect(buttons[8].top).toBeGreaterThan(buttons[0].top);
    expect(new Set(buttons.slice(0, 8).map(button => button.left)).size).toBe(8);
    for (const counter of await page.locator('.mh-counter-controls').all()) {
      expect(await counter.evaluate(el => [...el.children].every(child => {
        const parent = el.getBoundingClientRect(), rect = child.getBoundingClientRect();
        return rect.left >= parent.left - 1 && rect.right <= parent.right + 1 && rect.width > 0;
      }))).toBe(true);
    }
    const input = page.locator('.mh-layout-stack .mh-input-field');
    const label = page.locator('.mh-layout-stack .mh-input-label');
    expect((await label.boundingBox()).y).toBeLessThan((await input.boundingBox()).y + (await input.boundingBox()).height);
    expect((await label.boundingBox()).x + (await label.boundingBox()).width).toBeLessThanOrEqual((await input.boundingBox()).x);
    const columns = await page.locator('.mh-layout-row').last().evaluate(el => [...el.children].map(child => child.getBoundingClientRect().width));
    expect(columns[1] / columns[0]).toBeCloseTo(2, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole('button', { name: 'Increase counter 0', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'counter 0', exact: true })).toHaveValue('1');
});

test('studio validates drafts inline and top-level Save commits the pending field changes', async ({ page }) => {
  await studio(page);
  await page.locator('#globalVariablesNav').click();
  await page.locator('[data-action="selectVar"][data-name="count"]').first().click();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toHaveValue('count');
  await name.fill('other');
  await expect(page.locator('#dirtyIndicator')).toHaveText('Field edits pending');
  await page.locator('#saveVariableInspector').click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.field-error')).toContainText('already');
  await name.fill('renamed');
  await expect(name).not.toHaveAttribute('aria-invalid');
  await page.getByRole('spinbutton', { name: 'Min', exact: true }).fill('5.5');
  await page.getByRole('spinbutton', { name: 'Max', exact: true }).fill('2.5');
  await page.locator('#saveBtn').click();
  await expect(page.locator('.field-error')).toContainText('minimum');
  expect(await page.evaluate(() => window.modalClosed)).toBeFalsy();
  await page.getByRole('spinbutton', { name: 'Max', exact: true }).fill('10.5');
  await page.locator('#saveBtn').click();
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => (await import('/src/persistence.js')).readProject('test-room'));
  expect(saved.global.state.renamed).toEqual({ default: 1, min: 5.5, max: 10.5 });
  expect(saved.global.state.count).toBeUndefined();
});

test('studio adapts to narrow windows and keeps navigation, inputs and Save usable', async ({ page }) => {
  await studio(page);
  await page.locator('#globalVariablesNav').click();
  await page.locator('[data-action="selectVar"][data-name="count"]').first().click();
  for (const width of [1240, 768, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('#saveBtn')).toBeInViewport();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.scrollIntoViewIfNeeded();
    await expect(name).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect((await name.boundingBox()).width).toBeGreaterThan(100);
    expect((await name.boundingBox()).height).toBeLessThanOrEqual(30);
    await page.screenshot({ path: `test-results/studio-${width}.png`, fullPage: true });
  }
  await page.getByRole('tab', { name: 'Studio', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Debug', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#debug-tab')).toHaveAttribute('aria-hidden', 'false');
});

test('studio preserves valid drafts on navigation and locates JSON errors beside the editor', async ({ page }) => {
  await studio(page);
  await page.locator('#globalVariablesNav').click();
  await page.locator('[data-action="selectVar"][data-name="count"]').first().click();
  await page.getByRole('textbox', { name: 'Default Value (JSON or text)', exact: true }).fill('7');
  await page.locator('#projectSettingsNav').click();
  await expect(page.locator('#dirtyIndicator')).toHaveText('Unsaved changes');
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  const editor = page.locator('#jsonEditorHost .cm-content');
  await expect(editor).toHaveAccessibleName('Raw JSON Configuration');
  await expect(editor).toContainText('7');
  await editor.fill('{ invalid');
  await page.locator('#saveBtn').click();
  await expect(editor).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#json-tab .field-error')).toBeVisible();
  expect(await page.evaluate(() => window.modalClosed)).toBeFalsy();
  await editor.fill(JSON.stringify(project));
  await expect(editor).not.toHaveAttribute('aria-invalid');
  await page.locator('#syncFromJson').click();
  await expect(page.locator('#editorMessage')).toContainText('JSON applied');
});
