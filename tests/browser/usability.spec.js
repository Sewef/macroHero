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

test('runtime header tools use Lucide icons with accessible names', async ({ page }) => {
  await mount(page);
  await expect(page.getByRole('button', { name: 'Refresh values' }).locator('svg.lucide-refresh-cw')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByRole('button', { name: 'Open settings' }).locator('svg.lucide-sliders-horizontal')).toHaveAttribute('aria-hidden', 'true');
  await page.getByRole('button', { name: 'Open settings' }).click();
  expect(await page.evaluate(() => window.settingsOpened)).toBe(true);
});

test('settings opens the Studio in an Owlbear fullscreen modal', async ({ page }) => {
  await page.goto('/tests/browser/fixture.html');
  await page.waitForFunction(() => window.harness);
  const options = await page.evaluate(async () => {
    const sdk = (await import('/tests/browser/sdk.js')).default;
    let opened;
    sdk.modal.open = async value => { opened = value; };
    await (await import('/src/config.js')).openConfigModal();
    return opened;
  });
  expect(options).toEqual({ id: 'macrohero.config', url: '/configModal.html', fullScreen: true });
});

test('runtime iframe stays transparent with dark browser preferences and Owlbear themes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 400 });
  await page.addInitScript(raw => {
    localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw));
  }, project);
  // Model Owlbear's cross-origin embedding without assigning a CSS color-scheme
  // to the host. Its visual theme and the browser preference are independent.
  const hostUrl = 'http://localhost:4174/runtime-host';
  await page.context().grantPermissions(['local-network-access'], { origin: new URL(hostUrl).origin });
  await page.route(hostUrl, route => route.fulfill({ contentType: 'text/html', body: `<style>
    html { background: linear-gradient(90deg, #397d54 50%, #bd486b 50%); }
    body { margin: 0; }
    iframe { display: block; width: 320px; height: 400px; border: 0; }
  </style><iframe src="http://127.0.0.1:4174/"></iframe>` }));
  await page.goto(hostUrl);
  const frame = page.frames().find(candidate => candidate.parentFrame());
  await expect(frame.locator('.mh-title')).toHaveText(project.global.title);
  await expect(frame.locator('#loadingOverlay')).toBeHidden();
  const clip = { x: 8, y: 380, width: 300, height: 1 };
  for (const browser of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: browser });
    for (const mode of ['DARK', 'LIGHT']) {
      await frame.evaluate(async mode => (await import('/src/ui/theme.js')).applyTheme({ mode }), mode);
      await expect(frame.locator('body')).toHaveCSS('color-scheme', mode.toLowerCase());
      // Computed backgrounds alone miss the opaque canvas drawn by the browser.
      const visible = await page.screenshot({ clip });
      await page.locator('iframe').evaluate(element => { element.style.visibility = 'hidden'; });
      const backdrop = await page.screenshot({ clip });
      await page.locator('iframe').evaluate(element => { element.style.visibility = 'visible'; });
      expect(visible.equals(backdrop), `${mode} runtime with ${browser} browser preference should reveal the backdrop`).toBe(true);
    }
  }
});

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
    document.documentElement.classList.add('light-mode');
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
      expect((await field.boundingBox()).height).toBeLessThanOrEqual(52);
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
    expect((await label.boundingBox()).y + (await label.boundingBox()).height).toBeLessThanOrEqual((await input.boundingBox()).y);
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

test('selecting variables preserves explorer and workspace scroll positions', async ({ page }) => {
  const raw = structuredClone(project);
  raw.global.state = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`value${index}`, index]));
  await page.setViewportSize({ width: 1240, height: 600 });
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#globalVariablesNav')).toBeVisible();
  await page.locator('#globalVariablesNav').click();
  const workspace = page.locator('.variables-workspace-content');
  const workspaceItem = workspace.locator('[data-action="selectVar"][data-name="value30"]').first();
  await workspaceItem.scrollIntoViewIfNeeded();
  const workspaceOffset = await workspace.evaluate(element => element.scrollTop);
  expect(workspaceOffset).toBeGreaterThan(0);
  await workspaceItem.click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('value30');
  await expect.poll(() => page.locator('.variables-workspace-content').evaluate(element => element.scrollTop)).toBe(workspaceOffset);

  const sidebar = page.locator('.sidebar-body');
  const sidebarItem = page.locator('#globalVariablesList [data-action="selectVar"][data-name="value45"]').first();
  await sidebarItem.scrollIntoViewIfNeeded();
  const sidebarOffset = await sidebar.evaluate(element => element.scrollTop);
  expect(sidebarOffset).toBeGreaterThan(0);
  await sidebarItem.click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('value45');
  await expect.poll(() => sidebar.evaluate(element => element.scrollTop)).toBe(sidebarOffset);
});

test('explorer branches collapse independently and retain their state across navigation', async ({ page }) => {
  const raw = structuredClone(project);
  raw.global.computed = { double: 'Global.count * 2' };
  raw.pages.push({ id: 'second', label: 'Second', state: {}, computed: {}, layout: [] });
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#globalVariablesNav')).toBeVisible();
  const collapseState = page.getByRole('button', { name: 'Collapse global state' });
  await collapseState.focus();
  await collapseState.press('Enter');
  await expect(page.locator('#explorerGlobalState')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Expand global state' })).toBeFocused();
  await expect(page.locator('#explorerGlobalComputed')).toBeVisible();

  await page.getByRole('button', { name: 'Collapse global variables' }).click();
  await expect(page.locator('#globalVariablesList')).toBeHidden();
  await page.getByRole('button', { name: 'Expand global variables' }).click();
  await expect(page.locator('#explorerGlobalState')).toBeHidden();
  await page.getByRole('button', { name: 'Collapse application' }).click();
  await expect(page.locator('#projectTreeContent')).toBeHidden();
  await page.getByRole('button', { name: 'Expand application' }).click();
  await expect(page.locator('#explorerGlobalState')).toBeHidden();

  await page.getByRole('button', { name: 'Collapse First' }).click();
  await expect(page.locator('#pageTreeViews0')).toBeHidden();
  await expect(page.locator('#pageTreeViews1')).toBeVisible();
  await page.locator('#globalVariablesNav').click();
  await expect(page.getByRole('button', { name: 'Expand First' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#explorerGlobalState')).toBeHidden();
  await page.getByRole('button', { name: 'Collapse pages' }).click();
  await expect(page.locator('#pagesListSidebar')).toBeHidden();
  await page.getByRole('button', { name: 'Expand pages' }).click();
  await page.getByRole('button', { name: 'Expand First' }).click();
  await expect(page.locator('#pageTreeViews0')).toBeVisible();
});

test('selecting page variables preserves the editor scroll in a medium window', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].state = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`value${index}`, index]));
  await page.setViewportSize({ width: 768, height: 600 });
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('.page-tree-view[data-workspace="variables"]')).toBeVisible();
  await page.locator('.page-tree-view[data-workspace="variables"]').click();
  const item = page.locator('#pageStateWorkspace [data-action="selectVar"][data-name="value30"]').first();
  await item.scrollIntoViewIfNeeded();
  const editor = page.locator('.editor-main');
  const offset = await editor.evaluate(element => element.scrollTop);
  expect(offset).toBeGreaterThan(0);
  await item.click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('value30');
  await expect.poll(() => editor.evaluate(element => element.scrollTop)).toBe(offset);
});

test('studio page ID changes move state only when the project is saved', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('macroHero_evaluatedVariables_test-room', JSON.stringify({ first: { count: 42 } }));
  });
  await studio(page);
  const pageId = page.locator('#pageIdInput');
  await pageId.fill('renamed');
  await pageId.blur();
  const state = () => page.evaluate(async () => (await import('/src/persistence.js')).readRuntimeState('test-room'));
  expect(await state()).toEqual({ first: { count: 42 } });
  await page.locator('#undoBtn').click();
  await expect(pageId).toHaveValue('first');
  await page.locator('#redoBtn').click();
  await expect(pageId).toHaveValue('renamed');
  expect(await state()).toEqual({ first: { count: 42 } });
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  expect(await state()).toEqual({ renamed: { count: 42 } });
});

test('cancelling a page rename leaves stored state and project unchanged', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('macroHero_evaluatedVariables_test-room', JSON.stringify({ first: { count: 42 } }));
  });
  await studio(page);
  await page.locator('#pageIdInput').fill('renamed');
  await page.locator('#pageIdInput').blur();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#cancelBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => {
    const storage = await import('/src/persistence.js');
    return { project: await storage.readProject('test-room'), state: await storage.readRuntimeState('test-room') };
  });
  expect(saved.project.pages[0].id).toBe('first');
  expect(saved.state).toEqual({ first: { count: 42 } });
});

test('page renames survive switching through the JSON view', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('macroHero_evaluatedVariables_test-room', JSON.stringify({ first: { count: 42 } }));
  });
  await studio(page);
  await page.locator('#pageIdInput').fill('renamed');
  await page.locator('#pageIdInput').blur();
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  await expect(page.locator('#jsonEditorHost .cm-content')).toContainText('renamed');
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const state = await page.evaluate(async () => (await import('/src/persistence.js')).readRuntimeState('test-room'));
  expect(state).toEqual({ renamed: { count: 42 } });
});

test('expanded studio preview uses runtime components and computed values without running actions', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].computed = { doubled: 'Page.count * 2' };
  raw.pages[0].state.count = 4;
  raw.pages[0].layout = [
    { type: 'value', var: 'doubled', label: 'Double' },
    { type: 'counter', var: 'count', label: 'Count' },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  await page.locator('[data-action="expandPreview"]').click();
  const preview = page.frameLocator('iframe[title="Runtime preview"]');
  await expect(preview.locator('.mh-value-content')).toHaveText('8');
  await preview.getByRole('button', { name: 'Increase Count' }).click();
  await expect(preview.getByRole('spinbutton', { name: 'Count' })).toHaveValue('4');
  expect(await page.evaluate(async () => (await import('/src/persistence.js')).readRuntimeState('test-room'))).toEqual({});
});

test('expanded preview keeps the dark canvas transparent and follows Studio theme changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const raw = structuredClone(project);
  raw.pages[0].layout = [{ type: 'counter', label: 'Count', var: 'count' }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#pagePreview .runtime-design-host')).toBeVisible();
  await page.locator('[data-action="expandPreview"]').click();
  const iframe = page.locator('iframe[title="Runtime preview"]');
  const preview = page.frameLocator('iframe[title="Runtime preview"]');
  const input = preview.getByRole('spinbutton', { name: 'Count' });
  await expect(input).toHaveValue('0');
  const originalInput = await input.elementHandle();
  await expect(iframe).toHaveCSS('color-scheme', 'normal');
  for (const mode of ['DARK', 'LIGHT', 'DARK']) {
    await page.evaluate(async mode => (await import('/src/ui/theme.js')).applyTheme({ mode }), mode);
    await expect(input).toHaveCSS('color-scheme', mode.toLowerCase());
    const background = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mh-bg').trim());
    await expect(page.locator('.preview-overlay-canvas')).toHaveCSS('background-color', background);
    await expect(page.locator('#pagePreview .live-preview-surface')).toHaveCSS('background-color', background);
    await expect(iframe).toHaveCSS('background-color', background);
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mh-accent').trim());
    await expect(preview.locator('html')).toHaveCSS('--mh-accent', accent);
    // Reveal the Studio canvas directly to catch browser-painted white backgrounds.
    await iframe.evaluate(element => { element.style.background = 'transparent'; });
    const rect = await iframe.boundingBox();
    const clip = { x: rect.x + 10, y: rect.y + rect.height - 12, width: rect.width - 20, height: 1 };
    const visible = await page.screenshot({ clip });
    await iframe.evaluate(element => { element.style.visibility = 'hidden'; });
    const backdrop = await page.screenshot({ clip });
    expect(visible.equals(backdrop), `${mode} preview must reveal the Studio backdrop`).toBe(true);
    await iframe.evaluate(element => { element.style.removeProperty('visibility'); element.style.removeProperty('background'); });
    expect(await originalInput.evaluate(element => element.isConnected)).toBe(true);
  }
  await originalInput.dispose();
  await page.getByRole('button', { name: 'Close preview', exact: true }).click();
  await expect(iframe).toHaveCount(0);
});

test('studio locates nested selections and exposes their parent path', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [{ type: 'stack', label: 'Outer', children: [
    { type: 'row', label: 'Inner', children: [{ type: 'button', label: 'Nested action', onclick: ['Page.count += 1;'] }] },
  ] }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  await page.locator('[data-action="collapseAll"]').click();
  await page.getByRole('button', { name: 'Collapse application' }).click();
  await page.locator('#projectSearch').fill('Nested action');
  await page.locator('.project-search-result').getByText('Nested action').click();
  const selected = page.locator('#pageBuilder .builder-block[data-path="0.0.0"]');
  await expect(selected).toBeVisible();
  const path = page.getByRole('navigation', { name: 'Selected element path' });
  await expect(path.getByRole('button', { name: 'Nested action' })).toBeVisible();
  await path.getByRole('button', { name: 'Locate' }).click();
  await expect(selected).toBeFocused();
  await path.locator('[data-breadcrumb-path="0.0"]').click();
  await expect(page.locator('#pageBuilder .builder-block[data-path="0.0"]')).toBeFocused();
});

test('studio edits the page on the design surface with its hierarchy in the explorer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'title', text: 'Operations' },
    { type: 'row', children: [{ type: 'button', label: 'Action', onclick: [] }, { type: 'button', label: 'Reset', onclick: [] }] },
    { type: 'stack', children: [{ type: 'value', var: 'count', label: 'Count' }, { type: 'counter', var: 'count', label: 'Count' }] },
    { type: 'matrix', columns: 4, children: Array.from({ length: 4 }, (_, index) => ({ type: 'matrixButton', label: String(index + 1), icon: index === 0 ? '★' : '', variant: index === 0 ? 'primary' : 'default', onclick: [] })) },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const surface = page.getByLabel('Page design surface');
  await expect(surface.locator('[data-preview-path="1.0"]')).toBeVisible();
  await expect(page.locator('.editor-sidebar #pageBuilder .builder-block[data-path="1.0"]')).toBeVisible();
  const action = surface.locator('[data-preview-path="1.0"]');
  const actionBounds = await action.boundingBox();
  await page.mouse.click(actionBounds.x + actionBounds.width / 2, actionBounds.y + actionBounds.height / 2);
  await expect(page.locator('#propertyPanel input[data-prop="label"]')).toHaveValue('Action');
  await expect(page.locator('.editor-sidebar #pageBuilder .builder-block[data-path="1.0"]')).toHaveClass(/selected/);
  await expect(surface.locator('[data-preview-path="3.0"] .mh-matrix-icon')).toHaveText('★');
  await expect(surface.locator('[data-preview-path="3.0"] .mh-matrix-label')).toHaveText('1');
  await expect(surface.locator('[data-preview-path="3.0"]')).toHaveAttribute('data-variant', 'primary');
  const counterLabel = await surface.locator('[data-preview-path="2.1"] > .mh-counter-label').boundingBox();
  const counterControl = await surface.locator('[data-preview-path="2.1"] > .mh-counter-controls').boundingBox();
  expect(counterLabel.y + counterLabel.height).toBeLessThanOrEqual(counterControl.y + 1);
  await page.screenshot({ path: 'test-results/studio-designer-1280.png' });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('group', { name: 'Studio panels' }).getByRole('button', { name: 'Layout' }).click();
  await expect(page.getByRole('group', { name: 'Studio panels' }).getByRole('button', { name: 'Layout' })).toHaveAttribute('aria-pressed', 'true');
  await expect(surface).toBeVisible();
  const zoom = page.getByLabel('Zoom level');
  await expect.poll(async () => Number((await zoom.textContent()).replace('%', ''))).toBeLessThan(90);
  const initialZoom = Number((await zoom.textContent()).replace('%', ''));
  await page.getByRole('button', { name: 'Zoom in' }).click();
  expect(Number((await zoom.textContent()).replace('%', ''))).toBeGreaterThan(initialZoom);
  await page.getByRole('button', { name: 'Fit to width' }).click();
  await expect(zoom).toHaveText(`${initialZoom}%`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: 'test-results/studio-designer-390.png' });
});

test('designer selection keeps the toolbar height and canvas position stable', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].label = 'A very long page name for the selection breadcrumb';
  raw.pages[0].layout = [{ type: 'stack', children: [
    { type: 'row', children: [{ type: 'button', label: 'A very long selected action name', onclick: ['Page.count += 1;'] }] },
  ] }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/configModal.html');
  const bar = page.locator('.design-selection-bar');
  const surface = page.getByLabel('Page design surface');
  const selected = surface.locator('[data-preview-path="0.0.0"]');
  await expect(selected).toBeVisible();
  const before = { bar: await bar.boundingBox(), surface: await surface.boundingBox() };
  await selected.click();
  await expect(page.locator('[data-locate-element]')).toBeVisible();
  const after = { bar: await bar.boundingBox(), surface: await surface.boundingBox() };
  expect(after.bar.height).toBe(before.bar.height);
  expect(after.surface.y).toBe(before.surface.y);

  await page.setViewportSize({ width: 320, height: 900 });
  const panels = page.getByRole('group', { name: 'Studio panels' });
  await panels.getByRole('button', { name: 'Layout' }).click();
  await page.locator('[data-breadcrumb-root]').click();
  const narrowBefore = { bar: await bar.boundingBox(), surface: await surface.boundingBox() };
  await selected.click();
  await panels.getByRole('button', { name: 'Layout' }).click();
  const narrowAfter = { bar: await bar.boundingBox(), surface: await surface.boundingBox() };
  expect(narrowAfter.bar.height).toBe(narrowBefore.bar.height);
  expect(narrowAfter.surface.y).toBe(narrowBefore.surface.y);
  const breadcrumb = page.locator('#builderBreadcrumb');
  expect(await breadcrumb.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  const locate = page.locator('[data-locate-element]');
  await locate.scrollIntoViewIfNeeded();
  const breadcrumbBounds = await breadcrumb.boundingBox();
  const locateBounds = await locate.boundingBox();
  expect(locateBounds.x).toBeGreaterThanOrEqual(breadcrumbBounds.x);
  expect(locateBounds.x + locateBounds.width).toBeLessThanOrEqual(breadcrumbBounds.x + breadcrumbBounds.width + 1);
  expect(locateBounds.y).toBeGreaterThanOrEqual(narrowAfter.bar.y);
  expect(locateBounds.y + locateBounds.height).toBeLessThanOrEqual(narrowAfter.bar.y + narrowAfter.bar.height);
});

test('stack nesting preserves the presentation of its controls', async ({ page }) => {
  const raw = structuredClone(project);
  const fields = [
    { type: 'input', label: 'Count', var: 'count' },
    { type: 'counter', label: 'Count', var: 'count' },
    { type: 'value', label: 'Count', var: 'count' },
  ];
  raw.pages[0].layout = [...fields, { type: 'stack', children: [
    ...structuredClone(fields), { type: 'stack', children: structuredClone(fields) },
  ] }];
  await mount(page, raw);
  for (const width of [320, 800]) {
    await page.setViewportSize({ width, height: 800 });
    const groups = await page.locator('#content').evaluate(content => {
      const presentation = element => [element, ...element.querySelectorAll('*')].map(node => {
        const style = getComputedStyle(node);
        return {
          display: style.display, direction: style.flexDirection,
          columns: style.gridTemplateColumns, rows: style.gridTemplateRows,
          fontSize: style.fontSize, align: style.alignItems, gap: style.gap,
          padding: style.padding, after: getComputedStyle(node, '::after').content,
          height: node.getBoundingClientRect().height,
        };
      });
      return [...content.querySelectorAll('.mh-control')].map(presentation);
    });
    expect(groups.slice(3, 6)).toEqual(groups.slice(0, 3));
    expect(groups.slice(6, 9)).toEqual(groups.slice(0, 3));
  }
});

test('Studio native fields and buttons share runtime themes and interaction states', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'input', label: 'Count', var: 'count' },
    { type: 'button', label: 'Run', onclick: [] },
  ];
  const themes = [
    { mode: 'DARK' },
    { mode: 'LIGHT', primary: { main: '#6d28d9', dark: '#4c1d95', light: '#c4b5fd' } },
    { mode: 'DARK', primary: { main: '#2563eb', light: '#93c5fd' } },
    { mode: 'LIGHT' },
  ];
  const appearance = locator => locator.evaluate(element => {
    element.getAnimations().forEach(animation => animation.finish());
    const style = getComputedStyle(element);
    return Object.fromEntries(['color', 'backgroundColor', 'borderColor', 'borderStyle', 'borderRadius',
      'fontFamily', 'fontSize', 'fontWeight', 'minHeight', 'outline', 'boxShadow', 'opacity', 'cursor']
      .map(key => [key, style[key]]));
  });
  const capture = async (field, button) => {
    const states = [];
    for (const theme of themes) {
      await page.evaluate(async theme => (await import('/src/ui/theme.js')).applyTheme(theme), theme);
      await page.mouse.move(0, 0);
      await field.evaluate(element => { element.disabled = false; element.blur(); });
      states.push(await appearance(field));
      await field.focus();
      states.push(await appearance(field));
      await field.evaluate(element => { element.disabled = true; });
      states.push(await appearance(field));
      await field.evaluate(element => { element.disabled = false; });
      await button.evaluate(element => { element.disabled = false; element.blur(); });
      states.push(await appearance(button));
      await button.hover();
      states.push(await appearance(button));
      await page.mouse.move(0, 0);
      await button.focus();
      states.push(await appearance(button));
      await button.evaluate(element => { element.disabled = true; });
      states.push(await appearance(button));
      await button.evaluate(element => { element.disabled = false; element.blur(); });
    }
    return states;
  };
  await mount(page, raw);
  const runtime = await capture(page.locator('.mh-input-field'), page.locator('.mh-layout-button'));
  await page.evaluate(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#pageLabelInput')).toBeVisible();
  expect(await capture(page.locator('#pageLabelInput'), page.locator('#cancelBtn'))).toEqual(runtime);
});

test('JSON and property code editors follow the shared palette when the theme changes', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [{ type: 'button', label: 'Action', onclick: [] }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await page.locator('#pageBuilder .builder-block[data-path="0"] > .builder-block-head').click();
  const capture = async selector => {
    const result = [];
    for (const light of [false, true, false]) {
      await page.evaluate(light => document.documentElement.classList.toggle('light-mode', light), light);
      const editor = page.locator(selector).first();
      await expect(editor).toHaveCSS('color', light ? 'rgb(24, 32, 45)' : 'rgb(244, 245, 247)');
      result.push(await editor.evaluate(element => {
        const style = getComputedStyle(element);
        return { color: style.color, background: style.backgroundColor, fontSize: style.fontSize, border: style.borderColor };
      }));
    }
    return result;
  };
  const properties = await capture('#propertyPanel .cm-editor');
  await page.getByRole('tab', { name: 'JSON', exact: true }).click();
  expect(await capture('#jsonEditorHost .cm-editor')).toEqual(properties);
});

test('studio design controls use the same styles as runtime controls', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].state = { count: 0, text: 'Hello', flag: true, choice: 'A' };
  raw.pages[0].layout = [
    { type: 'counter', label: 'Count', var: 'count' },
    { type: 'button', label: 'Run', variant: 'primary', onclick: [] },
    { type: 'input', label: 'Name', var: 'text' },
    { type: 'checkbox', label: 'Enabled', var: 'flag' },
    { type: 'toggle', label: 'Toggle', var: 'flag' },
    { type: 'dropdown', label: 'Choice', var: 'choice', options: ['A', 'B'] },
    { type: 'value', label: 'Count', var: 'count' },
    { type: 'title', text: 'Heading' },
    { type: 'text', text: 'Description' },
    { type: 'divider' },
    { type: 'matrix', columns: 2, children: [{ type: 'matrixButton', label: 'Tile', onclick: [] }] },
    { type: 'row', children: [{ type: 'stack', children: [] }] },
  ];
  await mount(page, raw);
  const styles = selector => page.locator(selector).evaluate(element => {
    element.getAnimations().forEach(animation => animation.finish());
    const style = getComputedStyle(element);
    return { color: style.color, background: style.backgroundColor, fontSize: style.fontSize,
      borderRadius: style.borderRadius, borderColor: style.borderColor, colorScheme: style.colorScheme };
  });
  const runtimeCounter = await styles('.mh-counter-controls');
  const runtimeButton = await styles('.mh-layout-button');
  const componentSelectors = [
    '.mh-layout-input', '.mh-layout-checkbox', '.mh-layout-toggle', '.mh-layout-dropdown',
    '.mh-layout-value', '.mh-layout-title', '.mh-layout-text', '.mh-layout-divider',
    '.mh-layout-matrix', '.mh-layout-row', '.mh-layout-stack',
    '.mh-input-field', '.mh-counter-input', '.mh-dropdown-select', '.mh-checkbox-field',
  ];
  const runtimeComponents = await Promise.all(componentSelectors.map(styles));
  await page.evaluate(() => document.documentElement.classList.add('light-mode'));
  const runtimeLightCounter = await styles('.mh-counter-controls');
  const runtimeLightButton = await styles('.mh-layout-button');
  await page.evaluate(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#pagePreview [data-preview-path="0"] .mh-counter-controls')).toBeVisible();
  expect(await styles('#pagePreview [data-preview-path="0"] .mh-counter-controls')).toEqual(runtimeCounter);
  expect(await styles('#pagePreview [data-preview-path="1"].mh-layout-button')).toEqual(runtimeButton);
  for (const [index, selector] of componentSelectors.entries()) {
    expect(await styles(`#pagePreview ${selector}`)).toEqual(runtimeComponents[index]);
  }
  await page.evaluate(() => document.documentElement.classList.add('light-mode'));
  await expect.poll(() => styles('#pagePreview [data-preview-path="0"] .mh-counter-controls')).toEqual(runtimeLightCounter);
  await expect.poll(() => styles('#pagePreview [data-preview-path="1"].mh-layout-button')).toEqual(runtimeLightButton);
});

test('runtime controls on the design surface do not execute actions or persist state', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'counter', label: 'Count', var: 'count' },
    { type: 'button', label: 'Run', onclick: ['Page.count += 1;'] },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const counter = page.locator('#pagePreview [data-preview-path="0"]');
  await expect(counter.locator('.mh-counter-input')).toHaveValue('0');
  await counter.getByRole('button', { name: 'Increase Count' }).click();
  await expect(page.locator('#propertyPanel')).toContainText('counter');
  await expect(page.locator('#pagePreview [data-preview-path="0"] .mh-counter-input')).toHaveValue('0');
  await page.locator('#pagePreview [data-preview-path="1"]').click();
  await expect(page.locator('#propertyPanel input[data-prop="label"]')).toHaveValue('Run');
  expect(await page.evaluate(async () => (await import('/src/persistence.js')).readRuntimeState('test-room'))).toEqual({});
});

test('switching Studio pages and workspaces disposes design theme observers', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages.push({ id: 'second', label: 'Second', state: {}, computed: {}, layout: [] });
  await page.addInitScript(raw => {
    localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw));
    const OriginalObserver = window.MutationObserver;
    window.designObservers = 0;
    window.MutationObserver = class extends OriginalObserver {
      observe(target, options) {
        if (target === document.documentElement && options.attributeFilter?.join(',') === 'class,style' && !this.designObserver) {
          this.designObserver = true;
          window.designObservers++;
        }
        return super.observe(target, options);
      }
      disconnect() {
        if (this.designObserver) { this.designObserver = false; window.designObservers--; }
        return super.disconnect();
      }
    };
  }, raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#pagePreview .runtime-design-host')).toBeVisible();
  expect(await page.evaluate(() => window.designObservers)).toBe(1);
  await page.locator('[data-action="expandPreview"]').click();
  expect(await page.evaluate(() => window.designObservers)).toBe(2);
  await page.getByRole('button', { name: 'Close preview', exact: true }).click();
  expect(await page.evaluate(() => window.designObservers)).toBe(1);
  await page.getByRole('button', { name: 'Open page Second' }).click();
  await expect(page.locator('#pageLabelInput')).toHaveValue('Second');
  expect(await page.evaluate(() => window.designObservers)).toBe(1);
  await page.locator('#globalVariablesNav').click();
  expect(await page.evaluate(() => window.designObservers)).toBe(0);
  await page.getByRole('button', { name: 'Open page First' }).click();
  await expect(page.locator('#pageLabelInput')).toHaveValue('First');
  expect(await page.evaluate(() => window.designObservers)).toBe(1);
});

test('binding options show variable names without repeating their group', async ({ page }) => {
  const raw = structuredClone(project);
  raw.global.state = { globalValue: 1 };
  raw.pages[0].state = { pageValue: 2 };
  raw.pages[0].computed = { derivedValue: 'Page.pageValue * 2' };
  raw.pages[0].layout = [
    { type: 'counter', label: 'Count', var: 'pageValue' },
    { type: 'value', label: 'Result', var: 'derivedValue' },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await page.locator('#pagePreview [data-preview-path="0"]').click();
  const binding = page.getByLabel('Bind to', { exact: true });
  await expect(binding).toHaveValue('pageValue');
  await expect(binding.locator('optgroup[label="Page State"] option')).toHaveText('pageValue');
  await expect(binding.locator('optgroup[label="Global State"] option')).toHaveText('globalValue');
  await binding.selectOption('globalValue');
  await expect(binding).toHaveValue('globalValue');
  await page.locator('#pagePreview [data-preview-path="1"]').click();
  const readFrom = page.getByLabel('Read from', { exact: true });
  await expect(readFrom).toHaveValue('derivedValue');
  await expect(readFrom.locator('optgroup[label="Page Computed"] option')).toHaveText('derivedValue');
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => (await import('/src/persistence.js')).readProject('test-room'));
  expect(saved.pages[0].layout[0].var).toBe('globalValue');
});

test('studio composes layouts on the surface and enforces matrix contents', async ({ page }) => {
  await studio(page);
  const palette = page.getByRole('toolbar', { name: 'Insert components' });
  await expect(page.locator('#pagePreview .live-preview-surface')).toContainText('Empty page');
  await palette.getByRole('button', { name: 'Row', exact: true }).dragTo(page.locator('#pagePreview .design-empty-page'));
  await palette.getByRole('button', { name: 'Button', exact: true }).dragTo(page.locator('#pagePreview [data-preview-path="0"]'));
  await page.locator('#propertyPanel input[data-prop="label"]').fill('Start');
  await expect(page.locator('#pagePreview [data-preview-path="0.0"]')).toContainText('Start');
  await page.locator('[data-breadcrumb-root]').click();
  await palette.getByRole('button', { name: 'Matrix', exact: true }).click();
  await expect(palette.getByRole('button', { name: 'Row', exact: true })).toBeEnabled();
  await expect(palette.getByRole('button', { name: 'Tile', exact: true })).toBeEnabled();
  await palette.getByRole('button', { name: 'Tile', exact: true }).click();
  await expect(page.locator('#pagePreview [data-preview-path="1.0"]')).toBeVisible();
  await page.locator('[data-breadcrumb-root]').click();
  await palette.getByRole('button', { name: 'Row', exact: true }).dragTo(page.locator('#pagePreview [data-preview-path="1.0"]'));
  await expect(page.locator('#pagePreview .mh-layout-row')).toHaveCount(1);
  await palette.getByRole('button', { name: 'Text', exact: true }).click();
  await page.locator('#pagePreview [data-preview-path="2"]').dragTo(page.locator('#pagePreview [data-preview-path="0"]'));
  await expect(page.locator('#pagePreview [data-preview-path="0.1"]')).toBeVisible();
  await expect(page.locator('#pageBuilder .builder-block.selected').first()).toContainText('text');
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect(page.locator('#pagePreview [data-preview-path="0.2"]')).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('#pagePreview [data-preview-path="0.2"]')).toHaveCount(0);
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => (await import('/src/persistence.js')).readProject('test-room'));
  expect(saved.pages[0].layout.map(item => item.type)).toEqual(['row', 'matrix']);
  expect(saved.pages[0].layout[0].children.map(item => item.type).sort()).toEqual(['button', 'text']);
  expect(saved.pages[0].layout[1].children.map(item => item.type)).toEqual(['matrixButton']);
});

test('Preview aligns with the fields and Title stays accessible in every layout context', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'matrix', columns: 2, children: [{ type: 'matrixButton', label: 'Action', onclick: [] }] },
    { type: 'stack', children: [] },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const palette = page.getByRole('toolbar', { name: 'Insert components' });
  const title = palette.getByRole('button', { name: 'Title', exact: true });
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    if (width < 640) await page.getByRole('group', { name: 'Studio panels' }).getByRole('button', { name: 'Layout' }).click();
    await expect(title).toBeInViewport();
    await expect(palette.getByRole('button', { name: 'Divider', exact: true })).toBeInViewport();
    const input = await page.locator('#pageIdInput').boundingBox();
    const preview = await page.locator('.design-preview-button').boundingBox();
    expect(Math.abs(input.y + input.height - preview.y - preview.height)).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('#pageBuilder .builder-block[data-path="0.0"] > .builder-block-head').click();
  await expect(title).toBeEnabled();
  await title.click();
  await expect(page.locator('#pagePreview [data-preview-path="1"].mh-layout-title')).toHaveText('Title');
  await page.locator('#propertyPanel input[data-prop="text"]').fill('Overview');
  await expect(page.locator('#pagePreview [data-preview-path="1"]')).toHaveText('Overview');
  await page.locator('#pageBuilder .builder-block[data-path="2"] > .builder-block-head').click();
  await title.click();
  await expect(page.locator('#pagePreview [data-preview-path="2.0"].mh-layout-title')).toHaveText('Title');
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => (await import('/src/persistence.js')).readProject('test-room'));
  expect(saved.pages[0].layout.map(item => item.type)).toEqual(['matrix', 'title', 'stack']);
  expect(saved.pages[0].layout[1].text).toBe('Overview');
  expect(saved.pages[0].layout[0].children.map(item => item.type)).toEqual(['matrixButton']);
});

test('palette drops use gaps and empty space with a precise insertion marker', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'title', text: 'First' },
    { type: 'title', text: 'Last' },
    { type: 'row', children: [
      { type: 'title', text: 'Left' }, { type: 'title', text: 'Right' },
    ] },
    { type: 'matrix', columns: 2, children: [{ type: 'matrixButton', label: 'Tile', onclick: [] }] },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const source = page.locator('[data-insert-type="title"]');
  const surface = page.locator('#pagePreview');
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  const drag = async (x, y) => {
    await source.dispatchEvent('dragstart', { dataTransfer: transfer });
    await surface.dispatchEvent('dragover', { dataTransfer: transfer, clientX: x, clientY: y });
  };
  const drop = async (x, y) => {
    await surface.dispatchEvent('drop', { dataTransfer: transfer, clientX: x, clientY: y });
    await expect(page.locator('.design-drop-indicator')).toHaveCount(0);
  };
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect(page.getByLabel('Zoom level')).toHaveText('90%');
  const first = await page.locator('#pagePreview [data-preview-path="0"]').boundingBox();
  const last = await page.locator('#pagePreview [data-preview-path="1"]').boundingBox();
  const x = first.x + first.width / 2;
  const gap = (first.y + first.height + last.y) / 2;
  await drag(x, gap);
  const marker = page.locator('.design-drop-indicator');
  await expect(marker).toHaveAttribute('data-label', 'Insert here');
  expect(Math.abs((await marker.boundingBox()).y + 1 - gap)).toBeLessThan(2);
  await page.screenshot({ path: 'test-results/studio-insertion-marker.png' });
  await drop(x, gap);
  await expect(page.locator('#pagePreview .design-content > .mh-layout-title')).toHaveText(['First', 'Title', 'Last']);

  // The blank area below the page inserts at the end, without touching an object.
  const matrix = await page.locator('#pagePreview [data-preview-path="4"]').boundingBox();
  const blankY = matrix.y + matrix.height + 35;
  await drag(x, blankY);
  await expect(marker).toBeVisible();
  await drop(x, blankY);
  await expect(page.locator('#pagePreview [data-preview-path="5"].mh-layout-title')).toHaveText('Title');

  // Horizontal gaps use a vertical marker and preserve the Row's children.
  const left = await page.locator('#pagePreview [data-preview-path="3.0"]').boundingBox();
  const right = await page.locator('#pagePreview [data-preview-path="3.1"]').boundingBox();
  const gapX = (left.x + left.width + right.x) / 2;
  const rowY = left.y + left.height / 2;
  await drag(gapX, rowY);
  expect((await marker.boundingBox()).width).toBe(2);
  await drop(gapX, rowY);
  await expect(page.locator('#pagePreview [data-preview-path="3"] > .mh-layout-title')).toHaveText(['Left', 'Title', 'Right']);

  // An incompatible drop is rejected and leaves no stale marker after cancellation.
  const tile = await page.locator('#pagePreview [data-preview-path="4.0"]').boundingBox();
  await drag(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await expect(marker).toHaveCount(0);
  await source.dispatchEvent('dragend');
  await expect(page.locator('#pagePreview [data-preview-path="4"] > .mh-layout-title')).toHaveCount(0);

  const heading = await page.locator('#pagePreview [data-preview-path="0"]').boundingBox();
  await drag(heading.x + heading.width / 2, heading.y - 2);
  await expect(marker).toBeVisible();
  await source.dispatchEvent('dragend');
  await expect(marker).toHaveCount(0);
});

test('undoing a designer insertion clears stale selection and supports redo', async ({ page }) => {
  await studio(page);
  const palette = page.getByRole('toolbar', { name: 'Insert components' });
  await palette.getByRole('button', { name: 'Row', exact: true }).click();
  await palette.getByRole('button', { name: 'Button', exact: true }).click();
  await expect(page.locator('#pagePreview [data-preview-path="0.0"]')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('#pagePreview [data-preview-path="0.0"]')).toHaveCount(0);
  await expect(page.locator('#propertyPanel')).not.toContainText('Element not found');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('#pagePreview [data-preview-path="0.0"]')).toBeVisible();
});

test('designer edits relative layout widths and preserves matrix columns', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [{ type: 'row', children: [
    { type: 'stack', children: [] },
    { type: 'matrix', columns: 13, children: [] },
  ] }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await page.locator('#pagePreview [data-preview-path="0.1"]').click();
  const width = page.getByRole('spinbutton', { name: 'Width weight' });
  await width.fill('-1');
  await page.locator('#saveBtn').click();
  await expect(width).toHaveAttribute('aria-invalid', 'true');
  expect(await page.evaluate(() => window.modalClosed)).toBeFalsy();
  await width.fill('2');
  await expect(width).not.toHaveAttribute('aria-invalid');
  await expect.poll(async () => page.locator('#pagePreview [data-preview-path="0"] > [data-preview-path]').evaluateAll(nodes => nodes[1].getBoundingClientRect().width / nodes[0].getBoundingClientRect().width)).toBeGreaterThan(1.8);
  await expect(page.locator('#pagePreview [data-preview-path="0.1"]')).toHaveCSS('grid-template-columns', /(?:\S+\s+){12}\S+/);
  await page.locator('#saveBtn').click();
  await expect.poll(() => page.evaluate(() => window.modalClosed)).toBe(true);
  const saved = await page.evaluate(async () => (await import('/src/persistence.js')).readProject('test-room'));
  expect(saved.pages[0].layout[0].children[1]).toMatchObject({ type: 'matrix', flex: 2, columns: 13 });
});

test('objects can be dragged from the explorer into a layout on the surface', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [
    { type: 'row', children: [{ type: 'button', label: 'Action', onclick: [] }] },
    { type: 'text', text: 'Status' },
  ];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const source = page.locator('#pageBuilder .builder-block[data-path="1"] > .builder-block-head .builder-drag-handle');
  const target = page.locator('#pagePreview [data-preview-path="0"]');
  await expect(source).toBeVisible();
  await expect(target).toBeVisible();
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const start = await source.boundingBox();
  const end = await target.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 8, end.y + 8, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('#pagePreview [data-preview-path="0"]')).toContainText('Status');
  await expect(page.locator('#pagePreview [data-preview-path="1"]')).toHaveCount(0);
});

test('hierarchy drag can be cancelled or committed within the explorer', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [{ type: 'row', children: [] }, { type: 'text', text: 'Status' }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const source = page.locator('#pageBuilder .builder-block[data-path="1"] > .builder-block-head .builder-drag-handle');
  const target = page.locator('#pageBuilder .builder-block[data-path="0"] > .builder-block-head');
  const drag = async cancel => {
    await target.scrollIntoViewIfNeeded();
    await source.scrollIntoViewIfNeeded();
    const start = await source.boundingBox();
    const end = await target.boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await drag(true);
  await expect(page.locator('#pagePreview [data-preview-path="1"]')).toBeVisible();
  await drag(false);
  await expect(page.locator('#pagePreview [data-preview-path="0.0"]')).toContainText('Status');
  await expect(page.locator('#pagePreview [data-preview-path="1"]')).toHaveCount(0);
});

test('Studio opens the local Xalithra layout on the design surface', async ({ page }) => {
  const response = await page.request.get('/sheets/Xalithra.json');
  test.skip(!response.ok(), 'Local Xalithra sheet is unavailable');
  const raw = await response.json();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  const surface = page.getByLabel('Page design surface');
  await expect(surface.locator('[data-preview-path]').first()).toBeVisible();
  await expect(page.locator('[data-builder-page="0"] .builder-block').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/studio-xalithra.png' });
});

test('explorer opens and selects objects from different pages and workspaces', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].layout = [{ type: 'button', label: 'First action', onclick: [] }];
  raw.pages.push({ id: 'second', label: 'Second', state: {}, computed: {}, layout: [{ type: 'button', label: 'Second action', onclick: [] }] });
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('[data-builder-page="0"] .builder-block')).toBeVisible();
  await page.getByRole('button', { name: 'Expand objects in Second' }).click();
  const second = page.locator('[data-builder-page="1"] .builder-block[data-path="0"]');
  await expect(second).toContainText('Second action');
  await second.click();
  await expect(page.locator('#pageLabelInput')).toHaveValue('Second');
  await expect(page.locator('#propertyPanel input[data-prop="label"]')).toHaveValue('Second action');
  await expect(page.locator('[data-builder-page="0"] .builder-block[data-path="0"]')).not.toHaveClass(/selected/);
  await page.locator('#globalVariablesNav').click();
  const first = page.locator('[data-builder-page="0"] .builder-block[data-path="0"]');
  await first.focus();
  await first.press('Enter');
  await expect(page.locator('#pageLabelInput')).toHaveValue('First');
  await expect(page.locator('#propertyPanel input[data-prop="label"]')).toHaveValue('First action');
  await page.getByRole('button', { name: 'Open page Second' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#pageLabelInput')).toHaveValue('Second');
});

test('narrow studio switches panels and follows explorer selections', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), project);
  await page.goto('/configModal.html');
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  const panels = page.getByRole('group', { name: 'Studio panels' });
  await panels.getByRole('button', { name: 'Explorer' }).click();
  await expect(page.locator('.editor-sidebar')).toBeVisible();
  await expect(page.locator('.editor-main')).toBeHidden();
  await page.locator('#globalVariablesNav').click();
  await expect(page.locator('.editor-main')).toBeVisible();
  await expect(panels.getByRole('button', { name: 'Preview' })).toBeDisabled();
  await page.locator('#globalStateWorkspace [data-action="selectVar"][data-name="count"]').first().click();
  await expect(panels.getByRole('button', { name: 'Properties' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible();
  await panels.getByRole('button', { name: 'Explorer' }).click();
  await page.locator('.page-tree-view[data-workspace="layout"]').click();
  await panels.getByRole('button', { name: 'Preview' }).click();
  await expect(page.locator('#pagePreview')).toBeVisible();
  await expect(page.locator('#pageBuilder')).toBeHidden();
  await expect(page.locator('#saveBtn')).toBeInViewport();
});

test('variable references include components, computed expressions and events and are navigable', async ({ page }) => {
  const raw = structuredClone(project);
  raw.pages[0].computed = { doubled: 'count * 2' };
  raw.pages[0].hooks = [{ id: 'watcher', label: 'Count event', watch: 'OwlTrackers.onChange(Page.count, "HP")', commands: ['Page.count += 1;'] }];
  raw.pages[0].layout = [{ type: 'button', label: 'Increment', onclick: ['Page["count"] += 1;'] }];
  await page.addInitScript(raw => localStorage.setItem('com.sewef.macrohero/fullConfig/test-room', JSON.stringify(raw)), raw);
  await page.goto('/configModal.html');
  await expect(page.locator('#dirtyIndicator')).toHaveText('All changes saved');
  await page.locator('.page-tree-view[data-workspace="variables"]').click();
  await page.locator('#pageStateWorkspace [data-action="selectVar"][data-name="count"]').first().click();
  const references = page.locator('.variable-references');
  await expect(references.locator('[data-variable-reference]')).toHaveCount(3);
  await expect(references).toContainText('Increment');
  await expect(references).toContainText('doubled');
  await expect(references).toContainText('Count event');
  await references.getByRole('button', { name: /doubled/ }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('doubled');
  await page.locator('#pageStateWorkspace [data-action="selectVar"][data-name="count"]').first().click();
  await references.getByRole('button', { name: /Count event/ }).click();
  await expect(page.locator('#hookLabelInput')).toHaveValue('Count event');
  await page.locator('.page-tree-view[data-workspace="variables"]').click();
  let warning = '';
  page.once('dialog', async dialog => { warning = dialog.message(); await dialog.dismiss(); });
  await page.locator('#pageStateWorkspace [data-action="deleteVar"][data-name="count"]').click();
  expect(warning).toContain('Increment');
  expect(warning).toContain('doubled');
  expect(warning).toContain('Count event');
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
