import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDisplayText, displayDependencies, componentDependencies } from '../src/ui/displayBindings.js';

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

test('component subscriptions include values and dynamic option sources but exclude children', () => {
  const dependencies = componentDependencies({ var: 'hp', optionsVar: 'options', label: '${Global.name}', children: [
    { type: 'text', text: '${Pages.other.hp}' },
  ] }, 'sheet');
  assert.deepEqual(dependencies, new Set(['sheet.hp', 'sheet.options', 'Global.name']));
});
