/** Shared state/command controller for Lit templates. */
import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { styleMap } from 'lit/directives/style-map.js';
import { getVariableDefinition } from '../variableScope.js';
import { createDebugLogger } from '../debugMode.js';
import { bindTooltip } from './tooltips.js';
import { readValue, writeStateValue, resolveStateDependents } from './stateBindings.js';

const logger = createDebugLogger('UIComponent');

export class UIComponent {
  constructor(item, page, services) {
    this.item = item;
    this.page = page;
    this.services = services;
    this.element = null;
    this.presentation = {};
    this.disposed = false;
    this.texts = new Map();
    this.requestUpdate = () => {};
    this.attachRoot = element => {
      if (this.element === element) return;
      this.tooltipCleanup?.();
      this.element = element;
      if (element && this.item.tooltip) {
        this.tooltipCleanup = bindTooltip(element, this.item.tooltip, () => this.services.getVariableScopes(this.page));
      }
    };
  }

  render() { throw new Error('render() must be implemented by subclass'); }

  styles(extra = {}) {
    return styleMap({ '--mh-accent': this.color(), ...extra });
  }

  color(raw = this.item.color) {
    const value = this.text(raw ?? '').trim();
    // Omit empty or invalid results so the inherited/default color wins.
    return value && CSS.supports('color', value) ? value : undefined;
  }

  text(raw = this.item.label ?? this.item.text ?? this.item.content ?? '') {
    raw = String(raw);
    if (!raw.includes('${')) return raw;
    let entry = this.texts.get(raw);
    if (!entry || entry.stale) {
      entry = { value: entry?.value ?? '', stale: false };
      this.texts.set(raw, entry);
      const result = this.services.evaluateText(raw, this.page);
      if (result && typeof result.then === 'function') {
        result.then(value => {
          if (this.disposed || this.texts.get(raw) !== entry || entry.stale) return;
          entry.value = value;
          this.requestUpdate();
        }).catch(error => {
          if (this.disposed || this.texts.get(raw) !== entry || entry.stale) return;
          entry.value = 'Unavailable';
          this.handleError('Display expression', error);
          this.requestUpdate();
        });
      } else entry.value = result;
    }
    return entry.value;
  }

  invalidateText() {
    for (const entry of this.texts.values()) entry.stale = true;
  }

  getVariable(name) { return getVariableDefinition(this.page, name); }

  getResolvedValue(name, fallback) {
    return readValue(this.page, name, fallback);
  }

  missingVariable() {
    return html`<div class="mh-value-error" ${ref(this.attachRoot)}>Variable not found: ${this.item.var}</div>`;
  }

  handleError(context, error) {
    logger.error(`[${context}]`, error);
    if (!this.disposed && this.element) {
      this.element.setAttribute('title', `${context}: ${error?.message || String(error)}`);
    }
  }

  variableChanged() {}

  cleanup() {
    this.disposed = true;
    this.tooltipCleanup?.();
    this.element = null;
    this.texts.clear();
  }

  async executeOnUpdate(commands) {
    if (!commands?.length) return;
    await this.services.handleButtonClick(commands, this.page, this.services.globalVariables,
      null, this.page._pageIndex ?? 0);
  }

  async finishVariableChange(name, { onupdateCommands, resolveDependents = true, broadcast = true } = {}) {
    await this.executeOnUpdate(onupdateCommands);
    if (resolveDependents) await resolveStateDependents(this.page, name, this.services.globalVariables);
    if (broadcast) await this.services.broadcastConfigUpdated();
  }

  async commitVariableChange(name, value, options) {
    const resolved = await writeStateValue(this.page, name, value);
    await this.finishVariableChange(name, options);
    return resolved;
  }
}
