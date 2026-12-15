import { parse, parseExpressionAt } from 'acorn';

// Old names are kept here only to migrate saved project definitions.
const TOKEN_METADATA_METHOD_RENAMES = Object.freeze({
  getTokenMetadata: 'getMetadata',
  getTokenMetadataValue: 'getMetadataValue',
  setTokenMetadata: 'setMetadataValue',
  updateTokenMetadata: 'updateMetadata',
  mergeTokenMetadata: 'mergeMetadataValue',
  deleteTokenMetadata: 'deleteMetadataValue',
  getValue: 'getMetadataItemValue',
  setValue: 'setMetadataItemValue',
  addValue: 'addMetadataItemValue',
  getFlatValue: 'getMetadataProperty',
  setFlatValue: 'setMetadataProperty',
  getFlatMetadata: 'getMetadataObject',
  onMetadataChange: 'onMetadataChange',
  onChange: 'onMetadataChange',
});

const OPTIONS = { ecmaVersion: 'latest', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true, preserveParens: true };
const LEGACY_NAMESPACES = new Set(['tokenMetadata', 'TokenMetadata']);
const LEGACY_GLOBALS = new Set(Object.keys(TOKEN_METADATA_METHOD_RENAMES)
  .filter(name => /^(get|set|update|merge|delete)TokenMetadata/.test(name)));
const MAY_USE_LEGACY = /\b(?:tokenMetadata|TokenMetadata|(?:get|set|update|merge|delete)TokenMetadata(?:Value)?)\b/;

function children(node) {
  return Object.values(node).flatMap(value => Array.isArray(value)
    ? value.filter(child => child?.type) : value?.type ? [value] : []);
}

// Resolve lexical bindings before rewriting: local helpers and a local Token
// must never be replaced with calls on the integration namespace.
function lexicalScopes(ast) {
  const scopes = new WeakMap();
  const bindings = new WeakSet();
  const create = (parent, kind) => ({ parent, kind, names: new Set() });
  const bind = (pattern, scope) => {
    if (!pattern) return;
    if (pattern.type === 'Identifier') { scope.names.add(pattern.name); bindings.add(pattern); }
    else if (pattern.type === 'RestElement') bind(pattern.argument, scope);
    else if (pattern.type === 'AssignmentPattern') bind(pattern.left, scope);
    else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(element => bind(element, scope));
    else if (pattern.type === 'ObjectPattern') pattern.properties.forEach(property => bind(property.type === 'RestElement' ? property.argument : property.value, scope));
  };
  const visit = (node, parentScope) => {
    let scope = parentScope;
    if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
      if (node.type === 'FunctionDeclaration' && node.id) bind(node.id, parentScope);
      scope = create(parentScope, 'function');
      if (node.id) bind(node.id, scope);
      node.params.forEach(param => bind(param, scope));
    } else if (['ClassDeclaration', 'ClassExpression'].includes(node.type)) {
      if (node.type === 'ClassDeclaration' && node.id) bind(node.id, parentScope);
      scope = create(parentScope, 'block');
      if (node.id) bind(node.id, scope);
    } else if (['BlockStatement', 'CatchClause', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'SwitchStatement', 'StaticBlock'].includes(node.type)) {
      scope = create(parentScope, 'block');
      if (node.type === 'CatchClause') bind(node.param, scope);
    }
    scopes.set(node, scope);
    if (node.type === 'VariableDeclaration') {
      let owner = scope;
      if (node.kind === 'var') while (owner.parent && owner.kind !== 'function') owner = owner.parent;
      node.declarations.forEach(declaration => bind(declaration.id, owner));
    }
    children(node).forEach(child => visit(child, scope));
  };
  visit(ast, create(null, 'function'));
  return { scopes, bindings };
}

function isBound(scope, name) {
  for (let current = scope; current; current = current.parent) if (current.names.has(name)) return true;
  return false;
}

function isReference(node, parent, bindings) {
  if (bindings.has(node)) return false;
  if (!parent) return true;
  if (parent.type === 'MemberExpression' && parent.property === node && !parent.computed) return false;
  if (['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent.type) && parent.key === node && !parent.computed && !parent.shorthand) return false;
  if (['LabeledStatement', 'BreakStatement', 'ContinueStatement'].includes(parent.type)) return false;
  if (parent.type === 'AssignmentExpression' && parent.left === node || parent.type === 'UpdateExpression') return false;
  return true;
}

function replacementsFor(ast) {
  const { scopes, bindings } = lexicalScopes(ast);
  const replacements = [];
  const references = new Set();
  const legacyReferences = [];
  const replace = (node, text) => replacements.push({ from: node.start, to: node.end, text });
  const visit = (node, parent = null, dynamic = false) => {
    dynamic ||= node.type === 'WithStatement';
    const scope = scopes.get(node);
    if (!dynamic && node.type === 'MemberExpression' && node.object.type === 'Identifier' && LEGACY_NAMESPACES.has(node.object.name)
      && !isBound(scope, node.object.name) && !isBound(scope, 'Token')) {
      const oldName = node.computed ? node.property.type === 'Literal' ? node.property.value : null : node.property.name;
      const name = Object.hasOwn(TOKEN_METADATA_METHOD_RENAMES, oldName) ? TOKEN_METADATA_METHOD_RENAMES[oldName] : null;
      const written = parent?.type === 'AssignmentExpression' && parent.left === node || parent?.type === 'UpdateExpression';
      if (name && !written) {
        replace(node.object, 'Token');
        replace(node.property, node.computed ? JSON.stringify(name) : name);
        references.add(`${node.start}:${node.end}`);
      }
    } else if (!dynamic && node.type === 'Identifier' && LEGACY_GLOBALS.has(node.name) && !isBound(scope, node.name) && !isBound(scope, 'Token')
      && isReference(node, parent, bindings)) {
      const call = `Token.${TOKEN_METADATA_METHOD_RENAMES[node.name]}`;
      replace(node, parent?.type === 'Property' && parent.shorthand ? `${node.name}: ${call}` : call);
      references.add(`${node.start}:${node.end}`);
    }
    if (node.type === 'Identifier' && (LEGACY_NAMESPACES.has(node.name) || LEGACY_GLOBALS.has(node.name))
      && !isBound(scope, node.name) && isReference(node, parent, bindings)) legacyReferences.push(node);
    children(node).forEach(child => visit(child, node, dynamic));
  };
  visit(ast);
  const unique = [...new Map(replacements.map(replacement => [`${replacement.from}:${replacement.to}`, replacement])).values()];
  const unresolved = legacyReferences.filter(node => !unique.some(replacement => replacement.from === node.start && replacement.to === node.end));
  return { replacements: unique, count: references.size, unresolved: unresolved.length > 0 };
}

function apply(source, replacements) {
  let result = source;
  for (const { from, to, text } of [...replacements].sort((a, b) => b.from - a.from)) result = result.slice(0, from) + text + result.slice(to);
  return result;
}

export function migrateTokenMetadataApis(config) {
  let count = 0;
  const messages = [];
  const migrate = (source, expression, label) => {
    if (typeof source !== 'string' || !MAY_USE_LEGACY.test(source)) return source;
    try {
      const ast = expression ? parseExpressionAt(source, 0, OPTIONS) : parse(source, OPTIONS);
      if (expression && !/^\s*;*\s*$/.test(source.slice(ast.end))) throw new Error('unexpected text after expression');
      const result = replacementsFor(ast);
      if (result.unresolved) messages.push(`${label}: legacy token metadata references require a manual update to Token; compatibility aliases have been removed.`);
      count += result.count;
      return apply(source, result.replacements);
    } catch (error) {
      messages.push(`${label}: token metadata API could not be migrated: ${error.message}`);
      return source;
    }
  };
  const template = (source, label) => {
    if (typeof source !== 'string' || !MAY_USE_LEGACY.test(source)) return source;
    const replacements = [];
    let cursor = 0;
    while (cursor < source.length) {
      const start = source.indexOf('${', cursor);
      if (start < 0) break;
      cursor = start + 2;
      try {
        const ast = parseExpressionAt(source, cursor, OPTIONS);
        let end = ast.end;
        while (/\s/.test(source[end] || '')) end++;
        if (source[end] !== '}') throw new Error('unclosed interpolation');
        const result = replacementsFor(ast);
        if (result.unresolved) messages.push(`${label}: legacy token metadata references require a manual update to Token; compatibility aliases have been removed.`);
        replacements.push(...result.replacements);
        count += result.count;
        cursor = end + 1;
      } catch (error) {
        messages.push(`${label}: token metadata interpolation could not be migrated: ${error.message}`);
      }
    }
    return apply(source, replacements);
  };
  const computed = (scope, label) => {
    for (const [name, entry] of Object.entries(scope?.computed || {})) {
      if (typeof entry === 'string') scope.computed[name] = migrate(entry, true, `${label} computed.${name}`);
      else if (entry && typeof entry.eval === 'string') entry.eval = migrate(entry.eval, true, `${label} computed.${name}`);
    }
  };
  const commands = (owner, key, label) => {
    if (!Array.isArray(owner[key])) return;
    const source = owner[key].map(String).join('\n');
    const migrated = migrate(source, false, `${label} ${key}`);
    if (source !== migrated) owner[key] = migrated.split('\n');
  };
  const layout = (items, label) => (items || []).forEach(item => {
    for (const key of ['label', 'text', 'content', 'tooltip', 'placeholder']) {
      if (typeof item[key] === 'string') item[key] = template(item[key], `${label} ${key}`);
    }
    for (const key of ['onclick', 'onrightclick', 'onupdate']) commands(item, key, label);
    layout(item.children, label);
  });
  computed(config.global, 'Global');
  for (const [index, page] of (config.pages || []).entries()) {
    const label = page.label || page.id || `Page ${index + 1}`;
    computed(page, label);
    layout(page.layout, label);
    for (const hook of page.hooks || []) {
      for (const key of ['watch', 'condition']) if (typeof hook[key] === 'string') hook[key] = migrate(hook[key], true, `${label} event ${hook.id} ${key}`);
      commands(hook, 'commands', `${label} event ${hook.id}`);
    }
  }
  if (count) messages.unshift(`${count} token metadata API reference${count === 1 ? '' : 's'} migrated to Token.`);
  return { migrated: count > 0, messages };
}
