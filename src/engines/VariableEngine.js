/**
 * VariableEngine - Centralized variable resolution and evaluation
 * 
 * Consolidates:
 * - Expression evaluation (was in expressionEvaluator.js)
 * - Variable resolution (was in expressionEvaluator.js)
 * - Dependency tracking (was scattered)
 * - Command variable detection (was in executor.js)
 * 
 * Single place for ALL variable operations
 */

import { executionSandbox } from "./ExecutionSandbox.js";
import { eventBus } from "../events/EventBus.js";
import { variableStore } from "../stores/VariableStore.js";
import { createDebugLogger } from "../debugMode.js";
import { ASYNC_INTEGRATION_NAMES } from "../constants.js";

import { getVariableNames, hasVariable, isComputed, getComputedExpression, getScopeValues, getStateDefault } from "../variableScope.js";

const logger = createDebugLogger('VariableEngine');

// Cache for dependency graphs
let dependencyCache = new WeakMap();

// Pre-compiled regex patterns
const REGEX_PATTERNS = {
  awaitKeyword: /\bawait\s+/,
  thisReference: /\bthis\.(\w+)/g,
  variableIdentifier: /(?<![A-Za-z0-9_$])([A-Za-z_$][A-Za-z0-9_$]*)(?![A-Za-z0-9_$])/g,
};

// Build integration detection regex map
const INTEGRATION_REGEX_MAP = new Map();
ASYNC_INTEGRATION_NAMES.forEach(name => {
  INTEGRATION_REGEX_MAP.set(name, new RegExp(`\\b${name}\\.\\w+`, 'g'));
});

class VariableEngine {
  constructor() {
    // Event listeners for variable changes
    this.variableListeners = new Map();
  }

  /**
   * Explicitly invalidate cached dependency graph(s).
   * Use this when variable definitions are mutated in-place.
   * @param {Object|null} scopeConfig - Specific scope to invalidate. If omitted, clears all.
   */
  invalidateDependencyGraph(scopeConfig = null) {
    if (scopeConfig) {
      dependencyCache.delete(scopeConfig);
      return;
    }
    dependencyCache = new WeakMap();
  }

  /**
   * Register a listener for variable changes
   * @param {string} varName - Variable name
   * @param {Function} callback - Called when variable changes: (oldValue, newValue) => {}
   * @returns {Function} Unsubscribe function
   */
  onVariableChange(varName, callback) {
    if (!this.variableListeners.has(varName)) {
      this.variableListeners.set(varName, []);
    }
    
    const listeners = this.variableListeners.get(varName);
    listeners.push(callback);
    
    // Return unsubscribe function
    return () => {
      const index = listeners.indexOf(callback);
      if (index > -1) {
        listeners.splice(index, 1);
      }
    };
  }

  /**
   * Notify listeners about variable change
   */
  _notifyVariableChange(varName, oldValue, newValue) {
    if (this.variableListeners.has(varName)) {
      const listeners = this.variableListeners.get(varName);
      for (const callback of listeners) {
        try {
          callback(oldValue, newValue);
        } catch (error) {
          logger.error(`Error in listener for ${varName}:`, error);
        }
      }
    }
  }

  /**
   * Track variable dependencies through static identifier analysis.
   * This avoids evaluating expressions during graph construction.
   * @param {string} expression - Expression to analyze
   * @param {Object} scopeConfig - Scope containing state and computed declarations (needed for structure)
   * @returns {Set} Set of variable names actually used
   */
  _trackDependencies(expression, scopeConfig = {}, namespace = "Page") {
    const trackedVars = new Set();
    const varNames = getVariableNames(scopeConfig);
    const varSet = new Set(varNames);

    if (!expression || typeof expression !== 'string') {
      return trackedVars;
    }

    const namespacePattern = new RegExp(`\\b${namespace}\\.([A-Za-z_$][A-Za-z0-9_$]*)`, 'g');
    for (const match of expression.matchAll(namespacePattern)) {
      if (varSet.has(match[1])) trackedVars.add(match[1]);
    }

    return trackedVars;
  }

  /**
   * Evaluate a single expression
   * @param {string|number|boolean} expression - Expression to evaluate
   * @param {Object} resolvedVars - Variables available in scope
   * @returns {Promise<any>} Result
   */
  async evaluateExpression(expression, resolvedVars = {}, scopes = {}, options = {}) {
    try {
      // Literal values pass through unchanged
      if (expression === null || expression === undefined) return expression;
      if (typeof expression !== 'string') return expression;
      if (!expression.trim()) return expression;

      logger.log("Evaluating expression");

      // Detect if async is needed
      const hasAsync = this._hasAsyncCall(expression);

      // Execute through sandbox
      const result = hasAsync
        ? await executionSandbox.executeAsync(expression, resolvedVars, scopes)
        : executionSandbox.executeSync(expression, resolvedVars, scopes);

      return result;
    } catch (error) {
      logger.error('Evaluation error:', error);
      if (options.throwErrors) throw error;
      return null;
    }
  }

  /**
   * Check if expression has async calls
   */
  _hasAsyncCall(expression) {
    if (REGEX_PATTERNS.awaitKeyword.test(expression)) return true;
    
    // Check if any integration is used
    for (const [integrationName, regex] of INTEGRATION_REGEX_MAP.entries()) {
      if (regex.test(expression)) {
        // Reset regex state for next test
        regex.lastIndex = 0;
        return true;
      }
    }
    
    return false;
  }

  /**
   * Build and cache dependency graph from static dependency tracking.
   */
  _buildDependencyGraph(scopeConfig, namespace = "Page") {
    // Check cache first
    const cached = dependencyCache.get(scopeConfig);
    if (cached?.[namespace]) return cached[namespace];

    const dependencies = new Map();
    for (const varName of getVariableNames(scopeConfig)) {
      const deps = [];

      if (isComputed(scopeConfig, varName)) {
        const expr = String(getComputedExpression(scopeConfig.computed[varName]) ?? '');

        // Use tracking to detect actual dependencies
        let trackedDeps = this._trackDependencies(expr, scopeConfig, namespace);

        // Filter out self-references
        for (const depVar of trackedDeps) {
          if (depVar !== varName && !deps.includes(depVar)) {
            deps.push(depVar);
          }
        }

      }

      dependencies.set(varName, deps);
    }

    dependencyCache.set(scopeConfig, { ...(cached || {}), [namespace]: dependencies });
    return dependencies;
  }

  /**
   * Resolve variables in dependency order
   * @param {Object} scopeConfig - Scope containing state and computed declarations
   * @param {Object} resolvedVars - Already-resolved variables
   * @param {Set} varsToResolve - Only resolve these (optional)
   * @returns {Promise<Object>} All resolved variables
   */
  async resolveVariables(scopeConfig, resolvedVars = {}, varsToResolve = null, options = {}) {
    if (!scopeConfig) return resolvedVars;

    const resolved = { ...resolvedVars };
    const namespace = options.scope === "global" ? "Global" : "Page";
    const dependencies = this._buildDependencyGraph(scopeConfig, namespace);

    // Determine which variables to resolve
    let toResolve = varsToResolve;
    if (varsToResolve) {
      toResolve = new Set(varsToResolve);
      const toExpand = Array.from(varsToResolve);
      
      // Expand to include all dependencies
      while (toExpand.length > 0) {
        const varName = toExpand.pop();
        const deps = dependencies.get(varName) || [];
        for (const dep of deps) {
          if (!toResolve.has(dep)) {
            toResolve.add(dep);
            toExpand.push(dep);
          }
        }
      }
    }

    // Topological sort
    const sorted = this._topologicalSort(dependencies, toResolve, scopeConfig);

    // Resolve in order
    for (const varName of sorted) {

      try {
        let value;
        const oldValue = resolved[varName];

        if (isComputed(scopeConfig, varName)) {
          const index = options.scope === 'global' ? null : variableStore.config?.pages?.indexOf(scopeConfig);
          variableStore.setVariableStatus(varName, 'loading', index);
          value = await this.evaluateExpression(
            getComputedExpression(scopeConfig.computed[varName]),
            resolved,
            this._buildVariableScopes(resolved, scopeConfig, options),
            { throwErrors: true },
          );
          variableStore.setVariableStatus(varName, 'ready', index);
        } else {
          value = Object.prototype.hasOwnProperty.call(resolvedVars, varName)
            ? resolvedVars[varName]
            : (Object.prototype.hasOwnProperty.call(scopeConfig._resolved || {}, varName)
              ? scopeConfig._resolved[varName]
              : getStateDefault(scopeConfig, varName));
        }

        resolved[varName] = value;

        // Notify listeners and emit event for variable resolution
        if (oldValue !== value) {
          this._notifyVariableChange(varName, oldValue, value);
        }
        eventBus.emit('engine:variableResolved', varName, value);
      } catch (error) {
        logger.error('Error resolving variable:', varName, error);
        resolved[varName] = null;
        const index = options.scope === 'global' ? null : variableStore.config?.pages?.indexOf(scopeConfig);
        variableStore.setVariableStatus(varName, 'error', index, error.message || String(error));
      }
    }

    return resolved;
  }

  _buildVariableScopes(resolved, scopeConfig, options = {}) {
    const scope = options.scope || "page";
    const currentNames = getVariableNames(scopeConfig);
    const pick = names => Object.fromEntries(
      names.filter(name => Object.prototype.hasOwnProperty.call(resolved, name))
        .map(name => [name, resolved[name]])
    );

    if (scope === "global") {
      return { Global: pick(currentNames), Page: {}, Pages: options.pages || variableStore.getPagesResolved() };
    }
    return {
      Global: { ...(options.globalValues || variableStore.globalVariablesResolved) },
      Page: pick(currentNames),
      Pages: options.pages || variableStore.getPagesResolved(),
    };
  }

  /**
   * Resolve page variables as one cross-page dependency graph.
   * Local dependencies use Page.x; remote dependencies use Pages.pageId.x.
   * When targetNodeIds is provided, only those variables and their dependency
   * closure are evaluated. This keeps a Pages.foo.bar read from waking up every
   * computed variable and integration in the configuration.
   */
  async resolveAllPages(config, globalValues = {}, targetNodeIds = null) {
    const pages = config?.pages || [];
    const pageByKey = new Map();
    const values = {};
    const nodes = new Map();

    pages.forEach((page, pageIndex) => {
      const pageKey = page.id || `page_${pageIndex + 1}`;
      pageByKey.set(pageKey, { page, pageIndex });
      const cached = variableStore.pageVariablesResolved[pageIndex] || {};
      values[pageKey] = getScopeValues(page, cached);
      for (const name of getVariableNames(page)) {
        nodes.set(`${pageKey}.${name}`, {
          pageKey, pageIndex, name,
          computed: isComputed(page, name),
          expression: getComputedExpression(page.computed?.[name]),
        });
      }
    });

    const dependenciesFor = node => {
      if (!node.computed) return [];
      const expression = String(node.expression ?? "");
      const dependencies = new Set();
      for (const match of expression.matchAll(/\bPage\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
        const dependency = `${node.pageKey}.${match[1]}`;
        if (nodes.has(dependency)) dependencies.add(dependency);
      }
      for (const match of expression.matchAll(/\bPages\.([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
        const dependency = `${match[1]}.${match[2]}`;
        if (nodes.has(dependency)) dependencies.add(dependency);
      }
      return [...dependencies];
    };

    const completed = new Set();
    const resultStatuses = new Map();
    const visiting = new Set();
    const cyclic = new Set();
    const visit = async (nodeId, path = []) => {
      if (completed.has(nodeId)) return;
      if (visiting.has(nodeId)) {
        const cycleStart = path.indexOf(nodeId);
        const cycle = [...path.slice(Math.max(0, cycleStart)), nodeId];
        cycle.forEach(id => cyclic.add(id));
        logger.error(`Circular cross-page variable dependency: ${cycle.join(" -> ")}`);
        return;
      }
      const node = nodes.get(nodeId);
      if (!node) return;
      visiting.add(nodeId);
      for (const dependency of dependenciesFor(node)) {
        await visit(dependency, [...path, nodeId]);
      }
      visiting.delete(nodeId);

      if (node.computed) {
        variableStore.setVariableStatus(node.name, 'loading', node.pageIndex);
        try {
          if (cyclic.has(nodeId)) throw new Error('Circular variable dependency');
          values[node.pageKey][node.name] = await this.evaluateExpression(
            node.expression,
            { ...globalValues, ...values[node.pageKey] },
            { Global: { ...globalValues }, Page: values[node.pageKey], Pages: values },
            { throwErrors: true },
          );
          resultStatuses.set(nodeId, { state: 'ready' });
        } catch (error) {
          values[node.pageKey][node.name] = null;
          resultStatuses.set(nodeId, { state: 'error', message: error.message || String(error) });
        }
      }
      completed.add(nodeId);
    };

    const requestedNodeIds = targetNodeIds === null
      ? nodes.keys()
      : (targetNodeIds instanceof Set ? targetNodeIds : new Set(targetNodeIds));
    for (const nodeId of requestedNodeIds) {
      if (nodes.has(nodeId)) await visit(nodeId);
    }

    // Publish the value before its final status, without an await between them.
    const publish = (nodeId, name, value, pageIndex) => {
      variableStore.setVariableResolved(name, value, pageIndex);
      const status = resultStatuses.get(nodeId);
      if (status) variableStore.setVariableStatus(name, status.state, pageIndex, status.message);
    };
    if (targetNodeIds === null) {
      for (const [pageKey, { page, pageIndex }] of pageByKey) {
        if (!page._resolved) page._resolved = {};
        Object.assign(page._resolved, values[pageKey]);
        Object.entries(values[pageKey]).forEach(([name, value]) => {
          publish(`${pageKey}.${name}`, name, value, pageIndex);
        });
      }
    } else {
      // State dependencies already come from their stored/configured value.
      // Only computed nodes were freshly evaluated and need their cache updated.
      for (const nodeId of completed) {
        const node = nodes.get(nodeId);
        if (!node || !node.computed) continue;
        const pageEntry = pageByKey.get(node.pageKey);
        if (!pageEntry) continue;
        if (!pageEntry.page._resolved) pageEntry.page._resolved = {};
        const value = values[node.pageKey][node.name];
        pageEntry.page._resolved[node.name] = value;
        publish(nodeId, node.name, value, pageEntry.pageIndex);
      }
    }
    return values;
  }

  /**
   * Find computed page variables affected by page/global state changes.
   * Node IDs use "pageId.variable"; global inputs use "Global.variable".
   */
  getCrossPageDependents(config, changedNodeIds) {
    const changed = changedNodeIds instanceof Set
      ? changedNodeIds
      : new Set(Array.isArray(changedNodeIds) ? changedNodeIds : [changedNodeIds]);
    if (changed.size === 0) return new Set();

    const nodes = new Set();
    for (const [pageIndex, page] of (config?.pages || []).entries()) {
      const pageKey = page.id || `page_${pageIndex + 1}`;
      for (const name of getVariableNames(page)) nodes.add(`${pageKey}.${name}`);
    }

    const reverseDependencies = new Map();
    const addReverseDependency = (dependency, dependent) => {
      if (!reverseDependencies.has(dependency)) reverseDependencies.set(dependency, new Set());
      reverseDependencies.get(dependency).add(dependent);
    };

    for (const [pageIndex, page] of (config?.pages || []).entries()) {
      const pageKey = page.id || `page_${pageIndex + 1}`;
      for (const [name, entry] of Object.entries(page.computed || {})) {
        const dependent = `${pageKey}.${name}`;
        const expression = String(getComputedExpression(entry) ?? "");
        for (const match of expression.matchAll(/\bPage\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
          const dependency = `${pageKey}.${match[1]}`;
          if (nodes.has(dependency)) addReverseDependency(dependency, dependent);
        }
        for (const match of expression.matchAll(/\bPages\.([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
          const dependency = `${match[1]}.${match[2]}`;
          if (nodes.has(dependency)) addReverseDependency(dependency, dependent);
        }
        for (const match of expression.matchAll(/\bGlobal\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
          addReverseDependency(`Global.${match[1]}`, dependent);
        }
      }
    }

    const affected = new Set();
    const pending = [...changed];
    while (pending.length > 0) {
      const dependency = pending.pop();
      for (const dependent of reverseDependencies.get(dependency) || []) {
        if (affected.has(dependent)) continue;
        affected.add(dependent);
        pending.push(dependent);
      }
    }
    return affected;
  }

  /**
   * Topological sort of variables
   */
  _topologicalSort(dependencies, varsToResolve, scopeConfig) {
    const sorted = [];
    const completed = new Set();
    const visiting = new Set();

    const visit = (varName, path = []) => {
      if (completed.has(varName)) return;
      if (visiting.has(varName)) {
        logger.error(`Circular variable dependency: ${[...path, varName].join(' -> ')}`);
        return;
      }

      visiting.add(varName);
      const deps = dependencies.get(varName) || [];
      for (const dep of deps) visit(dep, [...path, varName]);
      visiting.delete(varName);
      completed.add(varName);
      sorted.push(varName);
    };

    if (varsToResolve) {
      for (const varName of varsToResolve) {
        if (hasVariable(scopeConfig, varName)) visit(varName);
      }
    } else {
      for (const varName of getVariableNames(scopeConfig)) visit(varName);
    }

    return sorted;
  }

  /**
   * Get variables used in commands
   */
  getVariablesUsedInCommands(commands) {
    const usedVars = new Set();

    for (const cmd of commands) {
      const cmdStr = String(cmd);
      // Match variable identifiers using pre-compiled regex
      const matches = cmdStr.matchAll(REGEX_PATTERNS.variableIdentifier);
      for (const match of matches) {
        usedVars.add(match[1]);
      }
    }

    return usedVars;
  }

  /**
   * Get variables affected by commands (those using integrations)
   */
  getAffectedVariables(commands, scopeConfig) {
    const affected = new Set();
    if (!scopeConfig) return affected;

    // Find integration calls in commands
    const integrationCalls = new Set();
    for (const cmd of commands) {
      const cmdStr = String(cmd);
      for (const [integration, regex] of INTEGRATION_REGEX_MAP.entries()) {
        if (regex.test(cmdStr)) {
          integrationCalls.add(integration);
          regex.lastIndex = 0; // Reset regex state
        }
      }
    }

    // Find variables that use these integrations
    for (const [varName, entry] of Object.entries(scopeConfig.computed || {})) {
      const expr = String(getComputedExpression(entry) ?? '');
      for (const integration of integrationCalls) {
        if (expr.includes(integration + '.')) {
          affected.add(varName);
          break;
        }
      }
    }

    return affected;
  }

  /**
   * Get dependent variables (variables that depend on changed ones)
   */
  getDependentVariables(scopeConfig, changedVars, options = {}) {
    if (!scopeConfig) return new Set();

    const changedSet = changedVars instanceof Set ? changedVars : new Set(Array.isArray(changedVars) ? changedVars : [changedVars]);
    const namespace = options.scope === "global" ? "Global" : "Page";
    const dependencies = this._buildDependencyGraph(scopeConfig, namespace);

    // Build reverse dependency map
    const reverseDeps = new Map();
    for (const [varName, deps] of dependencies.entries()) {
      for (const dep of deps) {
        if (!reverseDeps.has(dep)) reverseDeps.set(dep, new Set());
        reverseDeps.get(dep).add(varName);
      }
    }

    // Find all affected
    const affected = new Set(changedSet);
    const toProcess = Array.from(changedSet);

    while (toProcess.length > 0) {
      const varName = toProcess.pop();
      const dependents = reverseDeps.get(varName);
      if (dependents) {
        for (const dependent of dependents) {
          if (!affected.has(dependent)) {
            affected.add(dependent);
            toProcess.push(dependent);
          }
        }
      }
    }

    return affected;
  }
}

// Singleton instance
export const variableEngine = new VariableEngine();

export default VariableEngine;

