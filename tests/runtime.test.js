import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
const sdkSource = `
const OBR = {
  onReady(callback) { queueMicrotask(callback); },
  player: { async getId() { return 'test-player'; } },
  room: { id: 'test-room' },
};
export default OBR;
export const buildImage = () => { throw new Error('Unexpected SDK call'); };
export const buildShape = buildImage;
export const isImage = () => false;
`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@owlbear-rodeo/sdk') {
      return { url: `data:text/javascript,${encodeURIComponent(sdkSource)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const stored = new Map();
globalThis.localStorage = {
  getItem: key => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, String(value)),
  removeItem: key => stored.delete(key),
};
globalThis.window = { OBR: true };
const { variableEngine } = await import('../src/engines/VariableEngine.js');

const { variableStore } = await import('../src/stores/VariableStore.js');
const { normalizeConfig, prepareConfigForSave } = await import('../src/configSchema.js');
const { mergeRuntimeStateIntoConfig, getScopeValues } = await import('../src/variableScope.js');
const { handleButtonClick } = await import('../src/executor.js');
const { UIComponent } = await import('../src/ui/UIComponent.js');
const { CounterComponent } = await import('../src/ui/CounterComponent.js');
const storage = await import('../src/storage.js');
const { resolveAllPageVariables } = await import('../src/expressionEvaluator.js');

const storageKey = 'macroHero_evaluatedVariables_test-room';

beforeEach(async () => {
  await storage.clearAllRuntimeState();
  stored.clear();
  variableStore.clear();
  variableEngine.invalidateDependencyGraph();
});
afterEach(() => storage.flushPendingChanges());

function freezeDeclarations(config) {
  const freeze = value => {
    if (!value || typeof value !== 'object') return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };
  for (const scope of [config.global, ...config.pages]) {
    freeze(scope.state);
    freeze(scope.computed);
  }
}

async function setup(raw, savedState = {}) {
  const config = normalizeConfig({ schemaVersion: 3, ...raw });
  stored.set(storageKey, JSON.stringify(savedState));
  const runtimeState = await storage.loadAllRuntimeState();
  await storage.configureRuntimeStateStorage(config);
  mergeRuntimeStateIntoConfig(config, runtimeState);
  variableStore.setConfig(config);
  const global = await variableEngine.resolveVariables(config.global, config.global._resolved, null, { scope: 'global' });
  variableStore.setGlobalVariablesResolved(global);
  config._resolvedGlobal = global;
  freezeDeclarations(config);
  return { config, global, page: config.pages[0] };
}

test('canonical state and computed resolve in dependency order, including shorthand entries', async () => {
  const scope = {
    state: { count: 3, flag: false, nil: null, empty: '', missing: {} },
    computed: { result: 'Page.double + Page.count', double: { eval: 'Page.count * 2', min: 0 } },
  };
  const resolved = await variableEngine.resolveVariables(scope);
  assert.deepEqual(resolved, { count: 3, flag: false, nil: null, empty: '', missing: null, double: 6, result: 9 });
  assert.equal('variables' in scope, false);
});

test('dependency and integration detection use computed declarations only', () => {
  const scope = {
    state: { count: { default: 3, eval: 'GoogleSheets.getValue()' } },
    computed: { double: 'Page.count * 2', result: { eval: 'Page.double + 1' }, remote: 'GoogleSheets.getValue()' },
  };
  assert.deepEqual(variableEngine.getDependentVariables(scope, ['count']), new Set(['count', 'double', 'result']));
  assert.deepEqual(variableEngine.getAffectedVariables(['GoogleSheets.getValue()'], scope), new Set(['remote']));
});

test('restored state survives command mutation and dependent recalculation without changing defaults', async () => {
  const { config, global, page } = await setup({
    global: { state: { count: { default: 2 } }, computed: { doubled: 'Global.count * 2' } },
    pages: [{ id: 'sheet', label: 'Sheet', state: { count: { default: 3, min: 0, max: 10 } }, computed: { total: 'Page.count + Global.doubled' }, layout: [] }],
  }, { __global: { count: 4 }, sheet: { count: 7, total: 999, removed: 1 } });
  assert.equal(global.doubled, 8);
  await handleButtonClick(['Page.count += 2; Global.count += 1;'], page, global, null, 0);
  assert.equal(page._resolved.count, 9);
  assert.equal(page._resolved.total, 19);
  assert.equal(global.count, 5);
  assert.equal(global.doubled, 10);
  assert.equal(config.global.state.count.default, 2);
  assert.equal(page.state.count.default, 3);
  await storage.flushPendingChanges();
  assert.deepEqual(JSON.parse(stored.get(storageKey)), { __global: { count: 5 }, sheet: { count: 9 } });
  assert.equal('variables' in prepareConfigForSave(config).global, false);
});

test('local expression namespaces keep global and page values with the same name separate', async () => {
  const { global, page } = await setup({
    global: { state: { count: 20 } },
    pages: [{ id: 'sheet', label: 'Sheet', state: { count: 3 }, computed: { total: 'Global.count + Page.count' }, layout: [] }],
  });
  const resolved = await variableEngine.resolveVariables(page, { ...global, ...variableStore.getPageVariablesResolved(0) });
  assert.equal(resolved.total, 23);
});

test('commands clamp state and reject computed or undeclared assignments', async () => {
  const { page, global } = await setup({ global: {}, pages: [{
    id: 'sheet', label: 'Sheet', state: { count: { default: 2, min: 0, max: 5 } },
    computed: { doubled: 'Page.count * 2' }, layout: [],
  }] });
  await handleButtonClick(['Page.count = 50;'], page, global);
  assert.equal(page._resolved.count, 5);
  assert.equal(page._resolved.doubled, 10);
  await assert.rejects(handleButtonClick(['Page.doubled = 1;'], page, global), /computed and read-only/);
  await assert.rejects(handleButtonClick(['Page.unknown = 1;'], page, global), /not a declared variable/);
});

test('object state is independent of defaults, including nested command updates', async () => {
  const { page, global } = await setup({ global: {}, pages: [{
    id: 'sheet', label: 'Sheet', state: { inventory: { default: { items: ['sword'] } } }, layout: [],
  }] });
  await handleButtonClick(['Page.inventory.items.push("shield");'], page, global);
  assert.deepEqual(page._resolved.inventory, { items: ['sword', 'shield'] });
  assert.deepEqual(page.state.inventory.default, { items: ['sword'] });
});

test('targeted cross-page resolution follows canonical dependencies and stays lazy', async () => {
  const { config, global } = await setup({ global: { state: { bonus: 2 } }, pages: [
    { id: 'first', label: 'First', state: {}, computed: { result: 'Pages.second.doubled + Global.bonus', unused: '99' }, layout: [] },
    { id: 'second', label: 'Second', state: { count: 3 }, computed: { doubled: { eval: 'Page.count * 2' } }, layout: [] },
  ] });
  const resolved = await variableEngine.resolveAllPages(config, global, new Set(['first.result']));
  assert.equal(resolved.first.result, 8);
  assert.equal(resolved.second.doubled, 6);
  assert.equal(config.pages[0]._resolved.unused, undefined);
  assert.deepEqual(variableEngine.getCrossPageDependents(config, ['second.count']), new Set(['second.doubled', 'first.result']));
  await handleButtonClick(['Pages.second.count = 5;'], config.pages[0], global);
  assert.equal(config.pages[0]._resolved.result, 12);
  assert.equal(config.pages[1].state.count, 3);
});

test('computed globals can read page declarations without a legacy variables map', async () => {
  const { config, global } = await setup({
    global: { computed: { total: 'Pages.sheet.count * 2' } },
    pages: [{ id: 'sheet', label: 'Sheet', state: { count: 3 }, computed: { result: 'Global.total + 1' }, layout: [] }],
  });
  await resolveAllPageVariables(config, global, new Set(['sheet.result']));
  assert.equal(global.total, 6);
  assert.equal(config.pages[0]._resolved.result, 7);
});

test('components commit state and preserve computed declarations as read-only', async () => {
  const { page, global } = await setup({ global: {}, pages: [{
    id: 'sheet', label: 'Sheet', state: { count: { default: 2, min: 0, max: 5 } }, computed: { doubled: 'Page.count * 2' }, layout: [],
  }] });
  page._pageIndex = 0;
  const services = {
    globalVariables: global,
    getDependentVariables: (...args) => variableEngine.getDependentVariables(...args),
    resolveVariables: async (scope, base, _callback, only) => variableEngine.resolveVariables(scope, base, only),
    updateRenderedValue() {},
    async broadcastConfigUpdated() {},
  };
  const component = new UIComponent({ var: 'count' }, page, services);
  assert.equal(component.getResolvedValue('count'), 2);
  await component.commitVariableChange('count', 20);
  assert.equal(page._resolved.count, 5);
  assert.equal(page._resolved.doubled, 10);
  assert.equal(page.state.count.default, 2);
  await assert.rejects(component.commitVariableChange('doubled', 1), /computed and read-only/);
  assert.equal(page.computed.doubled, 'Page.count * 2');
});

test('counter edits keep the state value during deferred dependent resolution', async () => {
  const { page, global } = await setup({ global: {}, pages: [{
    id: 'sheet', label: 'Sheet', state: { count: { default: 2 } }, computed: { doubled: 'Page.count * 2' }, layout: [],
  }] });
  page._pageIndex = 0;
  const counter = new CounterComponent({ var: 'count' }, page, {
    globalVariables: global,
    getDependentVariables: (...args) => variableEngine.getDependentVariables(...args),
    resolveVariables: async (scope, base, callback, only) => {
      const resolved = await variableEngine.resolveVariables(scope, base, only);
      for (const name of only) callback(name, resolved[name]);
    },
    updateRenderedValue() {},
    async broadcastConfigUpdated() {},
  });
  counter.updateCounterValue({ value: '7' }, counter.getVariable('count'), 'count');
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(page._resolved.count, 7);
  assert.equal(page._resolved.doubled, 14);
  assert.equal(page.state.count.default, 2);
  counter.cleanup();
});

test('storage migrates old keys, removes calculated values, and rejects non-state writes', async () => {
  const { config } = await setup({ global: { state: { enabled: false } }, pages: [{
    id: 'sheet', label: 'Sheet', state: { count: 3 }, computed: { doubled: 'Page.count * 2' }, layout: [],
  }] }, { 0: { count: 8, doubled: 16, obsolete: 1 }, __global: { enabled: false }, removed: { count: 1 } });
  assert.deepEqual(config.pages[0]._resolved, { count: 8 });
  assert.deepEqual(JSON.parse(stored.get(storageKey)), { __global: { enabled: false }, sheet: { count: 8 } });
  await assert.rejects(storage.updateRuntimeState(0, 'doubled', 100), /State not declared/);
  await assert.rejects(storage.updateRuntimeState(0, 'unknown', 1), /State not declared/);
  await storage.updateRuntimeState(0, 'count', 9);
  await storage.flushPendingChanges();
  assert.equal(JSON.parse(stored.get(storageKey)).sheet.count, 9);
});

test('replacing the config clears resolved values from the previous config', async () => {
  await setup({ global: {}, pages: [{ id: 'sheet', label: 'Sheet', state: { previous: 2 }, layout: [] }] });
  variableStore.setVariableResolved('previous', 10, 0);
  variableStore.setConfig(normalizeConfig({ schemaVersion: 3, global: {}, pages: [{ id: 'other', label: 'Other', state: { next: 3 }, layout: [] }] }));
  assert.deepEqual(variableStore.getPageVariablesResolved(0), { next: 3 });
  assert.deepEqual(getScopeValues(variableStore.config.pages[0]), { next: 3 });
});

test('restoring a changed config flushes pending state and configures new declarations', async () => {
  const { config } = await setup({ global: {}, pages: [{ id: 'sheet', label: 'Sheet', state: { count: 3 }, layout: [] }] });
  await storage.updateRuntimeState(0, 'count', 9);
  const changed = prepareConfigForSave(config);
  changed.pages[0].state.added = { default: false };
  const { restoreRuntimeState } = await import('../src/config.js');
  await restoreRuntimeState(changed);
  assert.deepEqual(changed.pages[0]._resolved, { count: 9 });
  assert.equal(changed.pages[0].state.count, 3);
  await storage.updateRuntimeState(0, 'added', true);
  await storage.flushPendingChanges();
  assert.deepEqual(JSON.parse(stored.get(storageKey)).sheet, { count: 9, added: true });
});

test('storage persists cleanup even when every old scope is removed', async () => {
  await setup({ global: {}, pages: [] }, { removed: { obsolete: 1 } });
  assert.deepEqual(JSON.parse(stored.get(storageKey)), {});
});

test('renaming a page preserves persisted state and the page index lookup', async () => {
  await setup({ global: {}, pages: [{ id: 'sheet', label: 'Sheet', state: { count: 3 }, layout: [] }] }, { sheet: { count: 9 } });
  await storage.renameRuntimeStatePageScope('sheet', 'renamed');
  await storage.updateRuntimeState(0, 'count', 10);
  await storage.flushPendingChanges();
  assert.deepEqual(JSON.parse(stored.get(storageKey)), { renamed: { count: 10 } });
});
