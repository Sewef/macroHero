import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDisplayText, displayDependencies, componentDependencies, scriptDependencies, scriptReferencesIdentifier } from '../src/ui/displayBindings.js';

test('display interpolation handles nested braces, strings and parenthesized expressions', () => {
  const parts = splitDisplayText('Value ${({ label: "}", value: Page.hp }).value}; ${(Page.hp)}');
  assert.deepEqual(parts.map(({ expression, text }) => expression ?? text), [
    'Value ', '({ label: "}", value: Page.hp }).value', '; ', '(Page.hp)',
  ]);
  assert.deepEqual(splitDisplayText('Literal ${unfinished').map(part => part.text).join(''), 'Literal ${unfinished');
});

test('display dependencies retain precise local/global/remote scopes, including bracket syntax', () => {
  assert.deepEqual(displayDependencies('${Page.hp + Global.hp + Pages.other.hp + Page["bonus"]}', 'sheet'),
    new Set(['sheet.hp', 'Global.hp', 'other.hp', 'sheet.bonus']));
  assert.deepEqual(displayDependencies('${Pages.other.inventory.items.length}', 'sheet'), new Set(['other.inventory']));
  assert.deepEqual(displayDependencies('${Object.Page}', 'sheet'), new Set());
});

test('dynamic namespace access subscribes conservatively to the appropriate scope', () => {
  assert.deepEqual(displayDependencies('${Page[Global.key]}', 'sheet'), new Set(['sheet.*', 'Global.key']));
  assert.deepEqual(displayDependencies('${Pages.other[Global.key]}', 'sheet'), new Set(['other.*', 'Global.key']));
  assert.deepEqual(displayDependencies('${Pages[Global.page].hp}', 'sheet'), new Set(['Pages.*', 'Global.page']));
});

test('script dependencies parse bracket syntax and ignore comments and strings', () => {
  assert.deepEqual(scriptDependencies('Page["hp"]++; Global["score"] += Pages.other["hp"]; // Page.ignored\nconst text = "Global.fake";', 'sheet'),
    new Set(['sheet.hp', 'Global.score', 'other.hp']));
  assert.equal(scriptDependencies('Page.', 'sheet'), null);
  assert.equal(scriptReferencesIdentifier('count * 2', 'count'), true);
  assert.equal(scriptReferencesIdentifier('Page.count + "count"', 'count'), false);
});

test('component subscriptions include values and dynamic option sources but exclude children', () => {
  const dependencies = componentDependencies({ var: 'hp', optionsVar: 'options', label: '${Global.name}', children: [
    { type: 'text', text: '${Pages.other.hp}' },
  ] }, 'sheet');
  assert.deepEqual(dependencies, new Set(['sheet.hp', 'sheet.options', 'Global.name']));
});

test('component subscriptions include scoped color and border expressions', () => {
  assert.deepEqual(componentDependencies({ color: '${Page.tint}', borderColor: '${Global.border || Pages.theme.accent}' }, 'sheet'),
    new Set(['sheet.tint', 'Global.border', 'theme.accent']));
});
