import { parse, parseExpressionAt } from 'acorn';

const textPartsCache = new Map();

// Let the JS parser find the closing brace, including nested object literals,
// quoted braces and template literals inside an interpolation.
export function splitDisplayText(value) {
  const text = String(value ?? '');
  if (textPartsCache.has(text)) return textPartsCache.get(text);
  const parts = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf('${', cursor);
    if (start < 0) break;
    try {
      const ast = parseExpressionAt(text, start + 2, { ecmaVersion: 'latest', allowAwaitOutsideFunction: true, preserveParens: true });
      let end = ast.end;
      while (/\s/.test(text[end] || '') && end < text.length) end++;
      if (text[end] !== '}') throw new Error('Unclosed interpolation');
      if (start > cursor) parts.push({ text: text.slice(cursor, start) });
      parts.push({ expression: text.slice(start + 2, ast.end), ast, source: text.slice(start, end + 1) });
      cursor = end + 1;
    } catch {
      parts.push({ text: text.slice(cursor, start + 2) });
      cursor = start + 2;
    }
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  if (textPartsCache.size >= 1000) textPartsCache.delete(textPartsCache.keys().next().value);
  textPartsCache.set(text, parts);
  return parts;
}

function memberPath(node) {
  if (node.type === 'ChainExpression') return memberPath(node.expression);
  if (node.type === 'Identifier') return [node.name];
  if (node.type !== 'MemberExpression') return null;
  const parent = memberPath(node.object);
  const property = node.computed
    ? (node.property.type === 'Literal' ? String(node.property.value) : '*')
    : node.property.name;
  return parent ? (parent.includes('*') ? parent : [...parent, property]) : null;
}

function collectDependencies(nodes, pageKey) {
  const dependencies = new Set();
  const addPath = path => {
    if (path[0] === 'Page') dependencies.add(`${pageKey}.${path[1] || '*'}`);
    if (path[0] === 'Global') dependencies.add(`Global.${path[1] || '*'}`);
    if (path[0] === 'Pages') dependencies.add(path[1] && path[1] !== '*'
      ? `${path[1]}.${path[2] || '*'}` : 'Pages.*');
  };
  const visit = (node, parent = null) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'MemberExpression') {
      const path = memberPath(node);
      if (path && !(parent?.type === 'MemberExpression' && parent.object === node)) addPath(path);
    } else if (node.type === 'Identifier' && ['Page', 'Global', 'Pages'].includes(node.name)) {
      if (!(parent?.type === 'MemberExpression' && (!parent.computed || parent.object === node))) addPath([node.name]);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'start' || key === 'end') continue;
      if (Array.isArray(child)) child.forEach(value => visit(value, node));
      else if (child && typeof child === 'object') visit(child, node);
    }
  };
  for (const node of nodes) visit(node);
  return dependencies;
}

export function displayDependencies(value, pageKey) {
  return collectDependencies(splitDisplayText(value).map(part => part.ast).filter(Boolean), pageKey);
}

export function scriptDependencies(source, pageKey) {
  try {
    return collectDependencies([parse(String(source || ''), {
      ecmaVersion: 'latest', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true,
    })], pageKey);
  } catch { return null; }
}

export function scriptReferencesIdentifier(source, name) {
  let program;
  try {
    program = parse(String(source || ''), { ecmaVersion: 'latest', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true });
  } catch { return null; }
  let found = false;
  const visit = (node, parent = null) => {
    if (!node || typeof node !== 'object' || found) return;
    if (node.type === 'Identifier' && node.name === name
      && !(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed)
      && !(parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand)
      && !(parent?.type === 'VariableDeclarator' && parent.id === node)) found = true;
    for (const [key, child] of Object.entries(node)) {
      if (key === 'start' || key === 'end') continue;
      if (Array.isArray(child)) child.forEach(value => visit(value, node));
      else if (child && typeof child === 'object') visit(child, node);
    }
  };
  visit(program);
  return found;
}

export function componentDependencies(item, pageKey) {
  const dependencies = new Set();
  for (const name of [item.var, item.optionsVar]) if (name) dependencies.add(`${pageKey}.${name}`);
  for (const field of ['label', 'text', 'content', 'color', 'borderColor']) {
    for (const dependency of displayDependencies(item[field], pageKey)) dependencies.add(dependency);
  }
  return dependencies;
}

