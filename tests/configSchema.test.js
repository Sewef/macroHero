import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, prepareConfigForSave } from '../src/configSchema.js';

test('legacy variable definitions migrate to state and computed', () => {
  const config = normalizeConfig({
    schemaVersion: 3,
    global: { variables: { total: { value: 4, min: 0 }, doubled: { eval: 'Global.total * 2' } } },
    pages: [{ id: 'sheet', label: 'Sheet', variables: { name: { value: 'Ada' } }, layout: [] }],
  });
  assert.equal('variables' in config.global, false);
  assert.equal('variables' in config.pages[0], false);
  const saved = prepareConfigForSave(config);
  assert.deepEqual(saved.global.state, { total: { default: 4, min: 0 } });
  assert.deepEqual(saved.global.computed, { doubled: 'Global.total * 2' });
  assert.deepEqual(saved.pages[0].state, { name: { default: 'Ada' } });
  assert.equal('variables' in saved.global, false);
  assert.equal('variables' in saved.pages[0], false);
});

test('saving preserves canonical defaults and strips runtime caches', () => {
  const config = normalizeConfig({
    schemaVersion: 3,
    global: { state: { count: { default: 2 } }, computed: {} },
    pages: [{ id: 'sheet', label: 'Sheet', state: { count: { default: 3 } }, computed: {}, layout: [] }],
  });
  config.global._resolved = { count: 20 };
  config._resolvedGlobal = { count: 20 };
  config.pages[0]._resolved = { count: 30 };
  const saved = prepareConfigForSave(config);
  assert.equal(saved.global.state.count.default, 2);
  assert.equal(saved.pages[0].state.count.default, 3);
  assert.equal('_resolved' in saved.global, false);
  assert.equal('_resolvedGlobal' in saved, false);
  assert.equal('_resolved' in saved.pages[0], false);
  assert.deepEqual(prepareConfigForSave(saved), saved);
});

test('canonical definitions win over stale legacy definitions', () => {
  const saved = prepareConfigForSave({
    schemaVersion: 3,
    global: {
      state: { count: { default: 7 } },
      computed: { doubled: 'Global.count * 2' },
      variables: { count: { value: 99 }, obsolete: { value: 1 } },
    },
    pages: [],
  });
  assert.deepEqual(saved.global.state, { count: { default: 7 } });
  assert.deepEqual(saved.global.computed, { doubled: 'Global.count * 2' });
  assert.equal('variables' in saved.global, false);
});

test('pre-v3 imports migrate expressions and commands without rebuilding legacy declarations', () => {
  const config = normalizeConfig({
    schemaVersion: 2,
    global: { variables: { bonus: { value: 2 } } },
    pages: [{ label: 'Sheet', variables: { count: { value: 3 }, total: { eval: 'count + bonus' } }, layout: [
      { type: 'button', onclick: ['count += 1;'] },
    ] }],
  });
  assert.equal(config.pages[0].computed.total, 'Page.count + Global.bonus');
  assert.deepEqual(config.pages[0].layout[0].onclick, ['Page.count += 1;']);
  assert.equal('variables' in config.global, false);
  assert.equal('variables' in config.pages[0], false);
});
