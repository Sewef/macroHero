import { variableStore } from '../stores/VariableStore.js';
import { variableEngine } from '../engines/VariableEngine.js';
import { resolveAllPageVariables } from '../expressionEvaluator.js';
import { updateRuntimeState } from '../storage.js';
import { getVariableDefinition, getStateDefault, isComputed } from '../variableScope.js';

export function readValue(page, name, fallback) {
  const index = page._pageIndex;
  const cached = variableStore.config?.pages?.[index] === page ? variableStore.pageVariablesResolved[index] : null;
  for (const values of [cached, page._resolved]) {
    if (Object.prototype.hasOwnProperty.call(values || {}, name) && values[name] !== undefined) return values[name];
  }
  if (isComputed(page, name)) return fallback;
  const value = getStateDefault(page, name);
  return value === undefined ? fallback : value;
}

export function constrainValue(value, ...definitions) {
  for (const definition of definitions) {
    if (definition?.min !== undefined && value < definition.min) value = definition.min;
    if (definition?.max !== undefined && value > definition.max) value = definition.max;
  }
  return value;
}

// Every editable component uses the same write path. Publish synchronously so
// duplicate bindings update immediately; persistence already batches the writes.
export async function writeStateValue(page, name, value) {
  const definition = getVariableDefinition(page, name);
  if (!definition) throw new Error(`Variable not found: ${name}`);
  if (isComputed(page, name)) throw new Error(`Page.${name} is computed and read-only`);
  value = constrainValue(value, definition);
  page._resolved ??= {};
  page._resolved[name] = value;
  page._variablesVersion = (page._variablesVersion || 0) + 1;
  if (page._pageIndex !== undefined) {
    variableStore.setVariableStatus(name, 'ready', page._pageIndex);
    variableStore.setVariableResolved(name, value, page._pageIndex);
    await updateRuntimeState(page._pageIndex, name, value);
  }
  return value;
}

export async function resolveStateDependents(page, name, globalValues) {
  const config = variableStore.config;
  const pageKey = page.id || `page_${(page._pageIndex ?? 0) + 1}`;
  const affected = variableEngine.getCrossPageDependents(config, new Set([`${pageKey}.${name}`]));
  if (affected.size) await resolveAllPageVariables(config, globalValues, affected);
}
