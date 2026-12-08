/**
 * Expression services for canonical state/computed scopes, with UI callbacks
 * and cross-page resolution coordinated by VariableEngine.
 */

import { variableEngine } from "./engines/VariableEngine.js";
import { variableStore } from "./stores/VariableStore.js";
import { createDebugLogger } from "./debugMode.js";

import { getVariableNames, getComputedExpression } from "./variableScope.js";

const logger = createDebugLogger('expressionEvaluator');

/**
 * Evaluate a single variable expression
 * Delegated to VariableEngine
 */
export async function evaluateExpression(expression, resolvedVars = {}, scopes = {}) {
  logger.log("Delegating to VariableEngine");
  return variableEngine.evaluateExpression(expression, resolvedVars, scopes);
}

/**
 * Resolve all variables in dependency order
 * Delegated to VariableEngine
 */
export async function resolveVariables(scopeConfig, globalVars = {}, onVariableResolved = null, onlyVars = null, options = {}) {
  logger.log("Delegating to VariableEngine");
  const resolved = await variableEngine.resolveVariables(scopeConfig, globalVars, onlyVars, options);
  
  // Call the callback for requested declarations only.
  // The resolved object also contains base/global values; those should not be reported
  // as freshly resolved page variables.
  if (onVariableResolved) {
    const callbackVars = onlyVars
      ? Array.from(onlyVars)
      : getVariableNames(scopeConfig);

    for (const varName of callbackVars) {
      if (varName in resolved) {
        onVariableResolved(varName, resolved[varName]);
      }
    }
  }
  
  return resolved;
}

export async function resolveAllPageVariables(config, globalVars = {}, targetNodeIds = null) {
  logger.log("Resolving cross-page variables");
  let pages = await variableEngine.resolveAllPages(config, globalVars, targetNodeIds);
  const globalUsesPages = Object.values(config?.global?.computed || {}).some(entry => (
    /\bPages\./.test(String(getComputedExpression(entry)))
  ));
  if (globalUsesPages) {
    const resolvedGlobal = await variableEngine.resolveVariables(
      config.global,
      { ...globalVars },
      null,
      { scope: "global", pages },
    );
    getVariableNames(config.global).forEach(name => {
      globalVars[name] = resolvedGlobal[name];
    });
    variableStore.setGlobalVariablesResolved(globalVars);
    config._resolvedGlobal = { ...globalVars };
    pages = await variableEngine.resolveAllPages(config, globalVars, targetNodeIds);
  }
  return pages;
}

/**
 * Get variables used in commands
 * Delegated to VariableEngine
 */
export function getVariablesUsedInCommands(commands) {
  return variableEngine.getVariablesUsedInCommands(commands);
}

/**
 * Get variables affected by commands
 * Delegated to VariableEngine
 */
export function getAffectedVariables(commands, scopeConfig) {
  return variableEngine.getAffectedVariables(commands, scopeConfig);
}

/**
 * Get dependent variables
 * Delegated to VariableEngine
 */
export function getDependentVariables(scopeConfig, changedVars) {
  return variableEngine.getDependentVariables(scopeConfig, changedVars);
}

export default {
  evaluateExpression,
  resolveVariables,
  resolveAllPageVariables,
  getVariablesUsedInCommands,
  getAffectedVariables,
  getDependentVariables,
};

