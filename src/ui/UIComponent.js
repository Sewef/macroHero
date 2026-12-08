/**
 * Base UI Component Class
 * Provides common functionality for all UI components
 */

import { createDebugLogger } from "../debugMode.js";
import { variableStore } from "../stores/VariableStore.js";
import { updateRuntimeState } from "../storage.js";
import { getVariableDefinition, getStateDefault, isComputed } from "../variableScope.js";
import { parseMd, sanitizeHtml, MD_PATTERN } from "./markdownUtils.js";
const logger = createDebugLogger("UIComponent");

export class UIComponent {
  /**
   * @param {Object} item - Layout item configuration
   * @param {Object} page - Current page object
   * @param {Object} services - Services and callbacks provided by UI manager
   */
  constructor(item, page, services) {
    this.item = item;
    this.page = page;
    this.services = services;
    this.element = null;
  }

  /**
   * Render the component - must be overridden
   * @returns {HTMLElement} The rendered element
   */
  render() {
    throw new Error('render() must be implemented by subclass');
  }

  /**
   * Apply color styling to element
   * @param {HTMLElement} element - Element to style
   */
  applyColor(element) {
    if (this.item.color) {
      element.style.setProperty('--mh-accent', this.item.color);
    }
  }

  /**
   * Add an event listener to element
   * @param {HTMLElement} element - Element to attach listener to
   * @param {string} event - Event name (e.g., 'click', 'change')
   * @param {Function} handler - Event handler function
   */
  addEventListener(element, event, handler) {
    element.addEventListener(event, handler);
  }

  /**
   * Handle an error and log it
   * @param {string} context - Context for the error (e.g., component name)
   * @param {Error} error - The error object
   */
  handleError(context, error) {
    logger.error(`[${context}] Error:`, error);
  }

  /**
   * Get variable from page
   * @param {string} varName - Variable name
   * @returns {Object|null} Variable object or null if not found
   */
  getVariable(varName) {
    return getVariableDefinition(this.page, varName);
  }

  /**
   * Get current resolved value for a variable
   * @param {string} varName - Variable name
   * @param {*} defaultValue - Value to return if not found
   * @returns {*} The resolved value or default
   */
  getResolvedValue(varName, defaultValue = undefined) {
    if (this.page._resolved && this.page._resolved[varName] !== undefined) {
      return this.page._resolved[varName];
    }
    if (!isComputed(this.page, varName)) {
      const value = getStateDefault(this.page, varName);
      if (value !== undefined) return value;
    }
    return defaultValue;
  }

  /**
   * Set resolved value for a variable
   * @param {string} varName - Variable name
   * @param {*} value - Value to set
   */
  setResolvedValue(varName, value) {
    if (!this.page._resolved) {
      this.page._resolved = {};
    }
    this.page._resolved[varName] = value;
  }

  /**
   * Create a container element with specified class
   * @param {string} elementType - Element type (div, span, etc.)
   * @param {string} className - CSS class name(s)
   * @returns {HTMLElement} The created element
   */
  createElement(elementType = "div", className = "") {
    const element = document.createElement(elementType);
    if (className) {
      element.className = className;
    }
    return element;
  }

  /**
   * Apply a tooltip to an element.
   * Plain text, Markdown and HTML use the shared rich tooltip, with expressions
   * evaluated when the pointer enters the element.
   *
   * @param {HTMLElement} element - Target element
   * @param {string} rawTooltip - Tooltip string (may contain ${vars} or HTML tags)
   * @param {Function} getResolved - () => resolved vars object, called at hover time
   */
  static applyTooltip(element, rawTooltip, getResolved) {
    if (!rawTooltip) return;

    // MD first — marked handles inline HTML natively (mixed MD+HTML works)
    const isMd   = MD_PATTERN.test(rawTooltip);
    const isHtml = !isMd && rawTooltip.includes('<');

    const evaluate = () => {
      if (!rawTooltip.includes('${')) return rawTooltip;
      const scopes = getResolved();
      return rawTooltip.replace(/\$\{([^}]+)\}/g, (m, expr) => {
        try {
          const result = new Function('Page', 'Global', 'Pages', `return (${expr})`)(
            scopes.Page || {},
            scopes.Global || {},
            scopes.Pages || {},
          );
          return result !== undefined && result !== null ? String(result) : m;
        } catch {
          return m;
        }
      });
    };

    // All tooltip formats use the shared #mh-tooltip div.
    let tooltipEl = document.getElementById('mh-tooltip');
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.id = 'mh-tooltip';
      tooltipEl.style.cssText = [
        'position:fixed',
        'z-index:99999',
        'max-width:280px',
        'padding:6px 10px',
        'border-radius:6px',
        'font-size:12px',
        'line-height:1.5',
        'pointer-events:none',
        'display:none',
        'background:var(--mh-bg-secondary,#1e1e2e)',
        'color:var(--mh-text,#cdd6f4)',
        'border:1px solid var(--mh-accent,#89b4fa)',
        'box-shadow:0 4px 12px rgba(0,0,0,0.5)',
      ].join(';');
      document.body.appendChild(tooltipEl);
    }

    let hoverVersion = 0;
    const showTooltip = async (e) => {
      const version = ++hoverVersion;
      tooltipEl._mhOwner = element;
      let raw = evaluate();
      // Variables may not be resolved yet on first hover — retry after a frame
      if (raw.includes('${')) {
        await new Promise(r => setTimeout(r, 80));
        if (version !== hoverVersion || tooltipEl._mhOwner !== element) return;
        raw = evaluate();
      }
      if (isMd) tooltipEl.innerHTML = parseMd(raw);
      else if (isHtml) tooltipEl.innerHTML = sanitizeHtml(raw);
      else tooltipEl.textContent = raw;
      tooltipEl.style.display = 'block';
      UIComponent._positionTooltip(tooltipEl, e);
    };
    element._mhShowTooltip = showTooltip;
    element.addEventListener('mouseenter', showTooltip);
    element.addEventListener('mousemove', (e) => {
      if (tooltipEl._mhOwner === element) UIComponent._positionTooltip(tooltipEl, e);
    });
    element.addEventListener('mouseleave', (e) => {
      hoverVersion++;
      if (tooltipEl._mhOwner !== element) return;
      tooltipEl._mhOwner = null;
      tooltipEl.style.display = 'none';
      let parent = element.parentElement;
      while (parent && !parent._mhShowTooltip) parent = parent.parentElement;
      if (parent && e.relatedTarget instanceof Node && parent.contains(e.relatedTarget)) {
        parent._mhShowTooltip(e);
      }
    });
  }

  static _positionTooltip(el, e) {
    const margin = 10;
    const tw = el.offsetWidth  || 200;
    const th = el.offsetHeight || 60;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x = e.clientX + margin;
    let y = e.clientY + margin;
    if (x + tw > vw - margin) x = e.clientX - tw - margin;
    if (y + th > vh - margin) y = e.clientY - th - margin;
    el.style.left = `${Math.max(margin, x)}px`;
    el.style.top  = `${Math.max(margin, y)}px`;
  }

  /**
   * Register a container element for a variable in the shared renderedValueElements map.
   * Supports multiple elements per variable (array) so that duplicate vars on the same
   * page all receive external updates correctly.
   * @param {string} varName - Variable name
   * @param {HTMLElement} container - The container element to register
   */
  registerElement(varName, container) {
    const map = this.services.renderedValueElements;
    if (!Array.isArray(map[varName])) map[varName] = [];
    map[varName].push(container);
  }

  /**
   * Register a checkbox input element for a variable in the shared renderedCheckboxElements map.
   * Supports multiple checkboxes per variable (array).
   * @param {string} varName - Variable name
   * @param {HTMLElement} checkboxInput - The <input type="checkbox"> element to register
   */
  registerCheckboxElement(varName, checkboxInput) {
    const map = this.services.renderedCheckboxElements;
    if (!Array.isArray(map[varName])) map[varName] = [];
    map[varName].push(checkboxInput);
  }

  /**
   * Create a debounced version of a function
   * @param {Function} func - Function to debounce
   * @param {number} delayMs - Delay in milliseconds (default 500ms for UI updates)
   * @returns {Function} Debounced function and a cancel method
   */
  createDebouncedFunction(func, delayMs = 500) {
    let timeoutId = null;
    const debouncedFunc = (...args) => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        func.apply(this, args);
      }, delayMs);
    };
    debouncedFunc.cancel = () => clearTimeout(timeoutId);
    return debouncedFunc;
  }

  /**
   * Execute onupdate commands
   * @param {Array} commands - Array of command strings
   * @param {string} componentName - Name of the component (for debugging)
   */
  async executeOnUpdate(commands, componentName) {
    if (!Array.isArray(commands) || commands.length === 0) {
      return;
    }

    try {
      const pageObj = (this.services.currentPage !== null && this.services.currentPage !== undefined) 
        ? this.services.findPageByIndex(this.services.currentPage) 
        : this.page;
      const pageIndex = pageObj?._pageIndex ?? this.services.currentPage ?? 0;

      const onVariableResolved = (varName, value) => {
        pageObj._resolved[varName] = value;
        this.services.updateRenderedValue(varName, value, pageIndex);
      };

      await this.services.handleButtonClick(
        commands,
        pageObj,
        this.services.globalVariables,
        onVariableResolved,
        pageIndex
      );
    } catch (error) {
      this.handleError(componentName, error);
    }
  }

  /**
   * Resolve and refresh variables depending on a changed variable.
   * @param {string} varName - Changed variable name
   */
  async resolveDependentVariables(varName) {
    const dependentVars = this.services.getDependentVariables(this.page, [varName]);
    dependentVars.delete(varName);

    if (dependentVars.size > 0) {
      const baseResolved = {
        ...(this.services.globalVariables || {}),
        ...(this.page?._resolved || {}),
      };

      const resolved = await this.services.resolveVariables(
        this.page,
        baseResolved,
        null,
        dependentVars
      );

      for (const depVarName of dependentVars) {
        const value = resolved[depVarName];
        this.page._resolved[depVarName] = value;
        if (this.page._pageIndex !== undefined) {
          variableStore.setVariableResolved(depVarName, value, this.page._pageIndex);
        }
        this.services.updateRenderedValue(depVarName, value, this.page._pageIndex);
      }
    }
    await this.services.resolveCrossPageVariables?.(this.page.id, varName);
  }

  /**
   * Commit a component-driven variable value change through a shared pipeline.
   * @param {string} varName - Variable name
   * @param {*} newValue - New value
   * @param {Object} options - Optional behavior flags
   */
  async commitVariableChange(varName, newValue, options = {}) {
    const {
      componentName = "UIComponent",
      onupdateCommands = null,
      resolveDependents = true,
      broadcast = true,
    } = options;

    const variable = this.getVariable(varName);
    if (!variable) {
      throw new Error(`Variable not found: ${varName}`);
    }

    if (isComputed(this.page, varName)) {
      throw new Error(`Page.${varName} is computed and read-only`);
    }
    if (variable.min !== undefined && newValue < variable.min) newValue = variable.min;
    if (variable.max !== undefined && newValue > variable.max) newValue = variable.max;
    this.setResolvedValue(varName, newValue);
    this.page._variablesVersion = (this.page._variablesVersion || 0) + 1;

    if (this.page._pageIndex !== undefined) {
      variableStore.setVariableResolved(varName, newValue, this.page._pageIndex);
      variableStore.markVariableModified(varName);
      await updateRuntimeState(this.page._pageIndex, varName, newValue);
    }

    if (onupdateCommands && Array.isArray(onupdateCommands) && onupdateCommands.length > 0) {
      await this.executeOnUpdate(onupdateCommands, `${componentName}OnUpdate`);
    }

    if (resolveDependents) {
      await this.resolveDependentVariables(varName);
    }

    if (broadcast) {
      await this.services.broadcastConfigUpdated();
    }
  }
}

