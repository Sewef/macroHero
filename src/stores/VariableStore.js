/**
 * VariableStore - Centralized state management for variables
 * Single source of truth for page variables, global variables, and their resolved values
 * 
 * Replaces scattered state (config, currentPage, globalVariables, etc.)
 */

import { eventBus } from "../events/EventBus.js";
import { createDebugLogger } from "../debugMode.js";

import { getScopeValues } from "../variableScope.js";

const logger = createDebugLogger('VariableStore');

class VariableStore {
  constructor() {
    // Configuration
    this.config = null;
    this.currentPageIndex = null;

    // Variables state
    this.globalVariablesResolved = {}; // Resolved values
    
    this.pageVariablesResolved = []; // Array of resolved page variables
    
    // Metadata
    this.modifiedVariables = new Set(); // Track which variables were modified
    this.variableStatuses = new Map();
  }

  /**
   * Initialize store with configuration
   */
  setConfig(config) {
    this.config = config;
    this.globalVariablesResolved = getScopeValues(config.global, config._resolvedGlobal || {});
    this.pageVariablesResolved = (config.pages || []).map(page => getScopeValues(page));
    this.currentPageIndex = null;
    this.modifiedVariables.clear();
    this.variableStatuses.clear();
    logger.log("Config initialized");
    eventBus.emit('store:configChanged', config);
  }

  /**
   * Set resolved global variables
   */
  setGlobalVariablesResolved(resolved) {
    this.globalVariablesResolved = { ...resolved };
    logger.log("Global variables resolved");
    eventBus.emit('store:globalVariablesResolved', resolved);
  }

  getVariableStatus(name, pageIndex) {
    return this.variableStatuses.get(`${pageIndex ?? 'global'}:${name}`);
  }

  setVariableStatus(name, state, pageIndex, message = '') {
    const previous = this.getVariableStatus(name, pageIndex);
    const values = pageIndex == null ? this.globalVariablesResolved : this.pageVariablesResolved[pageIndex];
    // A successful empty/undefined result is still a usable cached result.
    const hasResult = previous?.hasResult ?? (values?.[name] !== undefined);
    const status = { state, message, hasResult: state === 'ready' || (state === 'loading' && hasResult) };
    this.variableStatuses.set(`${pageIndex ?? 'global'}:${name}`, status);
    eventBus.emit('store:variableStatusChanged', name, status, pageIndex);
  }

  /**
   * Set current page index and initialize its resolved variables
   */
  setCurrentPage(pageIndex) {
    if (pageIndex < 0 || pageIndex >= (this.config?.pages || []).length) {
      logger.warn('Invalid page index:', pageIndex);
      return;
    }

    this.currentPageIndex = pageIndex;
    const page = this.config.pages[pageIndex];
    
    // Initialize resolved page variables if not already done
    if (!this.pageVariablesResolved[pageIndex]) {
      this.pageVariablesResolved[pageIndex] = {};
    }

    logger.log('Current page set:', pageIndex);
    eventBus.emit('store:pageChanged', pageIndex, page);
  }

  /**
   * Get current page
   */
  getCurrentPage() {
    if (this.currentPageIndex === null) return null;
    return this.config?.pages?.[this.currentPageIndex] || null;
  }

  /**
   * Get current page resolved variables
   */
  getCurrentPageVariablesResolved() {
    if (this.currentPageIndex === null) return {};
    return this.pageVariablesResolved[this.currentPageIndex] || {};
  }

  /**
   * Update a resolved variable value
   * Emits event for UI updates
   */
  setVariableResolved(varName, value, pageIndex = null) {
    const targetIndex = pageIndex !== null ? pageIndex : this.currentPageIndex;

    if (targetIndex === null) {
      // Global variable
      this.globalVariablesResolved[varName] = value;
      this.modifiedVariables.add(varName);
      logger.log('Global variable resolved:', varName, '=', value);
      eventBus.emit('store:variableResolved', varName, value, null);
    } else {
      // Page variable
      if (!this.pageVariablesResolved[targetIndex]) {
        this.pageVariablesResolved[targetIndex] = {};
      }
      this.pageVariablesResolved[targetIndex][varName] = value;
      this.modifiedVariables.add(varName);
      logger.log('Page variable resolved:', varName, '=', value);
      eventBus.emit('store:variableResolved', varName, value, targetIndex);
    }
  }

  /**
   * Update a resolved global variable even when a page is currently selected.
   */
  setGlobalVariableResolved(varName, value) {
    this.globalVariablesResolved[varName] = value;
    this.modifiedVariables.add(varName);

    logger.log('Global variable resolved:', varName, '=', value);
    eventBus.emit('store:variableResolved', varName, value, null);
  }

  /**
   * Get a resolved variable value
   */
  getVariableResolved(varName, pageIndex = null) {
    const targetIndex = pageIndex !== null ? pageIndex : this.currentPageIndex;

    if (targetIndex === null) {
      return this.globalVariablesResolved[varName];
    } else {
      return this.pageVariablesResolved[targetIndex]?.[varName];
    }
  }

  /**
   * Get all resolved variables (merged: global + page)
   */
  getAllResolvedVariables(pageIndex = null) {
    const targetIndex = pageIndex !== null ? pageIndex : this.currentPageIndex;

    if (targetIndex === null) {
      return { ...this.globalVariablesResolved };
    } else {
      return {
        ...this.globalVariablesResolved,
        ...(this.pageVariablesResolved[targetIndex] || {}),
      };
    }
  }

  /**
   * Get declared values for one page, preferring the latest resolved cache.
   */
  getPageVariablesResolved(pageIndex) {
    const page = this.config?.pages?.[pageIndex];
    if (!page) return {};
    const cached = this.pageVariablesResolved[pageIndex] || {};
    return getScopeValues(page, cached);
  }

  /**
   * Build the Pages.<pageId> namespace used by expressions and scripts.
   */
  getPagesResolved() {
    return Object.fromEntries((this.config?.pages || []).map((page, pageIndex) => [
      page.id || `page_${pageIndex + 1}`,
      this.getPageVariablesResolved(pageIndex),
    ]));
  }

  /**
   * Track that a variable was modified
   */
  markVariableModified(varName) {
    this.modifiedVariables.add(varName);
    logger.log('Variable marked as modified:', varName);
  }

  /**
   * Get all modified variables and clear the set
   */
  getAndClearModifiedVariables() {
    const modified = new Set(this.modifiedVariables);
    this.modifiedVariables.clear();
    return modified;
  }

  /**
   * Clear all state (for cleanup/reset)
   */
  clear() {
    this.config = null;
    this.currentPageIndex = null;
    this.globalVariablesResolved = {};
    this.pageVariablesResolved = [];
    this.modifiedVariables.clear();
    this.variableStatuses.clear();
    logger.log("Store cleared");
  }
}

// Singleton instance
export const variableStore = new VariableStore();

export default VariableStore;

