import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, prepareConfigForSave } from '../src/configSchema.js';

function project(overrides = {}) {
  return { schemaVersion: 3, global: { state: {}, computed: {} }, pages: [{
    id: 'sheet', label: 'Sheet', state: {}, computed: {}, layout: [], ...overrides,
  }] };
}

test('metadata API migration covers computed values, nested UI commands and event scripts', () => {
  const raw = project({
    computed: { metadata: 'await tokenMetadata.getTokenMetadata(Page.token)',
      hp: { eval: 'await getTokenMetadataValue(Page.token, "stats")' } },
    hooks: [{ id: 'changed', watch: 'TokenMetadata.onChange(Page.token, "stats")',
      condition: '(await tokenMetadata.getFlatValue(Page.token, "stats", "hp")) > 0',
      commands: ['await tokenMetadata.mergeTokenMetadata(Page.token, "stats", { hp: 1 });'] }],
    layout: [{ type: 'stack', children: [{ type: 'button',
      onclick: ['await setTokenMetadata(Page.token, "stats", { hp: 2 });'],
      onrightclick: ['await tokenMetadata.deleteTokenMetadata(Page.token, "stats");'],
      onupdate: ['await tokenMetadata.updateTokenMetadata(Page.token, { stats: {} });'],
    }] }],
  });
  raw.global.computed = { all: 'tokenMetadata.getTokenMetadata(Global.token)' };
  const config = normalizeConfig(raw);
  assert.equal(config.global.computed.all, 'Token.getMetadata(Global.token)');
  const page = config.pages[0];
  assert.equal(page.computed.metadata, 'await Token.getMetadata(Page.token)');
  assert.equal(page.computed.hp.eval, 'await Token.getMetadataValue(Page.token, "stats")');
  assert.equal(page.hooks[0].watch, 'Token.onMetadataChange(Page.token, "stats")');
  assert.equal(page.hooks[0].condition, '(await Token.getMetadataProperty(Page.token, "stats", "hp")) > 0');
  assert.deepEqual(page.hooks[0].commands, ['await Token.mergeMetadataValue(Page.token, "stats", { hp: 1 });']);
  const button = page.layout[0].children[0];
  assert.deepEqual(button.onclick, ['await Token.setMetadataValue(Page.token, "stats", { hp: 2 });']);
  assert.deepEqual(button.onrightclick, ['await Token.deleteMetadataValue(Page.token, "stats");']);
  assert.deepEqual(button.onupdate, ['await Token.updateMetadata(Page.token, { stats: {} });']);
  assert.equal(config._migration.migrated, true);
  assert.ok(config._migration.messages.some(message => message.includes('token metadata API')));
  assert.equal(raw.pages[0].computed.metadata, 'await tokenMetadata.getTokenMetadata(Page.token)');
});

test('array and object metadata helpers receive distinct Token method names', () => {
  const config = normalizeConfig(project({ layout: [{ type: 'button', onclick: [
    'await tokenMetadata.getValue(id, key, "HP");',
    'await tokenMetadata.setValue(id, key, "HP", 3);',
    'await tokenMetadata.addValue(id, key, "HP", -1);',
    'await tokenMetadata.getFlatValue(id, key, "health");',
    'await tokenMetadata.setFlatValue(id, key, "health", 2);',
    'await tokenMetadata.getFlatMetadata(id, key);',
    'tokenMetadata.onMetadataChange(id, key);',
  ] }] }));
  assert.deepEqual(config.pages[0].layout[0].onclick, [
    'await Token.getMetadataItemValue(id, key, "HP");',
    'await Token.setMetadataItemValue(id, key, "HP", 3);',
    'await Token.addMetadataItemValue(id, key, "HP", -1);',
    'await Token.getMetadataProperty(id, key, "health");',
    'await Token.setMetadataProperty(id, key, "health", 2);',
    'await Token.getMetadataObject(id, key);',
    'Token.onMetadataChange(id, key);',
  ]);
});

test('migration preserves comments, literal strings, property names and locally shadowed helpers', () => {
  const source = [
    '// tokenMetadata.getTokenMetadata(id) remains a comment',
    'const text = "getTokenMetadata(id)";',
    'const pattern = /tokenMetadata.getTokenMetadata/;',
    'function local(tokenMetadata) { return tokenMetadata.getTokenMetadata(id); }',
    'function helper(getTokenMetadata) { return getTokenMetadata(id); }',
    '{ const Token = custom; tokenMetadata.getTokenMetadata(id); }',
    'const obj = { getTokenMetadata };',
    'const read = tokenMetadata /* keep comment */ ["getTokenMetadataValue"];',
    'await tokenMetadata?.getTokenMetadata(id);',
    'const { getTokenMetadata: customRead } = custom;',
    'await getTokenMetadata(id);',
  ];
  const config = normalizeConfig(project({ layout: [{ type: 'button', onclick: source }] }));
  assert.deepEqual(config.pages[0].layout[0].onclick, [
    ...source.slice(0, 6),
    'const obj = { getTokenMetadata: Token.getMetadata };',
    'const read = Token /* keep comment */ ["getMetadataValue"];',
    'await Token?.getMetadata(id);',
    source[9],
    'await Token.getMetadata(id);',
  ]);
});

test('nested display expressions migrate without rewriting static text or script examples in state', () => {
  const text = 'tokenMetadata.getTokenMetadata(id) ${ (await tokenMetadata.getTokenMetadataValue(Page.token, { key: "}" }.key)) } end';
  const config = normalizeConfig(project({
    state: { sample: 'tokenMetadata.getTokenMetadata(id)' },
    layout: [{ type: 'text', text, tooltip: '${ tokenMetadata.getFlatValue(Page.token, "stats", "hp") }',
      children: [{ type: 'input', placeholder: '${getTokenMetadata(Page.token)}' }] }],
  }));
  const element = config.pages[0].layout[0];
  assert.equal(element.text, 'tokenMetadata.getTokenMetadata(id) ${ (await Token.getMetadataValue(Page.token, { key: "}" }.key)) } end');
  assert.equal(element.tooltip, '${ Token.getMetadataProperty(Page.token, "stats", "hp") }');
  assert.equal(element.children[0].placeholder, '${Token.getMetadata(Page.token)}');
  assert.equal(config.pages[0].state.sample, 'tokenMetadata.getTokenMetadata(id)');
});

test('migration reports dynamic legacy calls and invalid JavaScript without altering them', () => {
  const config = normalizeConfig(project({ computed: { broken: 'tokenMetadata.getTokenMetadata(' },
    layout: [{ type: 'button', onclick: ['const api = tokenMetadata;', 'api[Page.method](Page.token);'] }] }));
  assert.equal(config.pages[0].computed.broken, 'tokenMetadata.getTokenMetadata(');
  assert.deepEqual(config.pages[0].layout[0].onclick, ['const api = tokenMetadata;', 'api[Page.method](Page.token);']);
  assert.ok(config._migration.messages.some(message => message.includes('could not be migrated')));
  assert.ok(config._migration.messages.some(message => message.includes('require a manual update to Token')));
});

test('metadata migration is automatic for v2 imports and idempotent for v3 reloads and exports', () => {
  const legacy = { schemaVersion: 2, global: { variables: {} }, pages: [{ label: 'Sheet',
    variables: { token: { value: 'hero' }, hp: { eval: 'tokenMetadata.getFlatValue(token, "stats", "hp")' } },
    layout: [{ type: 'button', onclick: ['tokenMetadata.setFlatValue(token, "stats", "hp", 3);'] }],
  }] };
  const saved = prepareConfigForSave(legacy);
  assert.equal(saved.pages[0].computed.hp, 'Token.getMetadataProperty(Page.token, "stats", "hp")');
  assert.deepEqual(saved.pages[0].layout[0].onclick, ['Token.setMetadataProperty(Page.token, "stats", "hp", 3);']);
  assert.deepEqual(prepareConfigForSave(saved), saved);
  assert.equal(normalizeConfig(saved)._migration.migrated, false);
});
