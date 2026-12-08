// Shared access to canonical state/computed declarations. Runtime values live
// in resolved caches; declarations and their defaults are never mutated.
export function isState(scope, name) {
  return Object.prototype.hasOwnProperty.call(scope?.state || {}, name);
}

export function isComputed(scope, name) {
  return Object.prototype.hasOwnProperty.call(scope?.computed || {}, name);
}

export function hasVariable(scope, name) {
  return isState(scope, name) || isComputed(scope, name);
}

export function getVariableNames(scope) {
  return [...new Set([...Object.keys(scope?.state || {}), ...Object.keys(scope?.computed || {})])];
}

export function getVariableDefinition(scope, name) {
  if (!hasVariable(scope, name)) return null;
  const computed = isComputed(scope, name);
  const entry = computed ? scope.computed[name] : scope.state[name];
  if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) return entry;
  return computed ? { eval: entry } : { default: entry };
}

export function getComputedExpression(entry) {
  return entry !== null && typeof entry === 'object' ? entry.eval : entry;
}

export function getStateDefault(scope, name) {
  if (!isState(scope, name) || isComputed(scope, name)) return undefined;
  const entry = getVariableDefinition(scope, name);
  return Object.prototype.hasOwnProperty.call(entry, 'default') ? structuredClone(entry.default) : null;
}

export function getScopeValues(scope, cached = {}) {
  return Object.fromEntries(getVariableNames(scope).map(name => [
    name,
    Object.prototype.hasOwnProperty.call(cached, name)
      ? cached[name]
      : (Object.prototype.hasOwnProperty.call(scope?._resolved || {}, name)
        ? scope._resolved[name]
        : getStateDefault(scope, name)),
  ]));
}

export function mergeRuntimeStateIntoConfig(config, runtimeState, globalStateId = '__global') {
  if (!config || !runtimeState) return;
  const restore = (scope, values) => {
    if (!scope) return;
    scope._resolved = Object.fromEntries(
      Object.entries(values || {}).filter(([name]) => isState(scope, name) && !isComputed(scope, name)),
    );
  };
  restore(config.global, runtimeState[globalStateId]);
  for (const page of config.pages || []) restore(page, runtimeState[page.id]);
}
