import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { live } from 'lit/directives/live.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { UIComponent } from './UIComponent.js';
import { constrainValue } from './stateBindings.js';
import { isComputed } from '../variableScope.js';

function formatNumber(value) {
  return Number.isFinite(value) ? String(Number(value.toFixed(10))) : '0';
}

export class CounterComponent extends UIComponent {
  constructor(...args) {
    super(...args);
    this.saveTimer = null;
    this.draft = null;
    this.pendingWrite = Promise.resolve();
  }

  get step() {
    const step = Number(this.item.step ?? this.getVariable(this.item.var)?.step ?? 1);
    return Number.isFinite(step) && step !== 0 ? step : 1;
  }

  render() {
    const variable = this.getVariable(this.item.var);
    if (!variable) return this.missingVariable();
    const computed = isComputed(this.page, this.item.var);
    const value = Number(this.getResolvedValue(this.item.var, this.item.min ?? 0)) || 0;
    const label = this.text(this.item.label ?? this.item.var);
    return html`<div class="mh-control mh-layout-counter" style=${this.styles()} ${ref(this.attachRoot)}>
      <span class="mh-field-label mh-counter-label">${label}</span>
      <div class="mh-counter-controls">
        <button type="button" class="mh-counter-btn" ?disabled=${computed}
          aria-label=${`Decrease ${label}`} @click=${() => this.nudge(-1)}>-</button>
        <input type="number" class="mh-field-input mh-counter-input" inputmode="decimal" aria-label=${label}
          .value=${live(this.draft ?? formatNumber(value))} ?disabled=${computed} title=${computed ? 'Calculated value' : ''}
          step=${this.step} min=${ifDefined(this.item.min ?? variable.min)} max=${ifDefined(this.item.max ?? variable.max)}
          @input=${event => this.updateValue(event.currentTarget.value)}
          @change=${event => this.updateValue(event.currentTarget.value, true)}
          @blur=${event => this.updateValue(event.currentTarget.value, true)}>
        <button type="button" class="mh-counter-btn" ?disabled=${computed}
          aria-label=${`Increase ${label}`} @click=${() => this.nudge(1)}>+</button>
      </div>
    </div>`;
  }

  nudge(direction) {
    const parsed = this.draft === null || this.draft.trim() === '' ? NaN : Number(this.draft);
    const value = Number.isFinite(parsed) ? parsed : Number(this.getResolvedValue(this.item.var, 0));
    this.updateValue(formatNumber(value + direction * this.step), true);
  }

  updateValue(raw, normalize = false) {
    if (isComputed(this.page, this.item.var)) return;
    this.draft = raw;
    if (!raw.trim() || !Number.isFinite(Number(raw))) {
      if (normalize) { this.draft = null; this.requestUpdate(); }
      return;
    }
    const value = constrainValue(Number(raw), this.item, this.getVariable(this.item.var));
    if (normalize) { this.draft = formatNumber(value); this.requestUpdate(); }
    if (value === Number(this.getResolvedValue(this.item.var))) return;

    this.pendingWrite = this.commitVariableChange(this.item.var, value, { resolveDependents: false, broadcast: false })
      .catch(error => this.handleError('Counter', error));
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(async () => {
      try {
        await this.pendingWrite;
        await this.finishVariableChange(this.item.var, { onupdateCommands: this.item.onupdate });
      } catch (error) { this.handleError('Counter', error); }
    }, 150);
  }

  variableChanged(name, value, pageIndex) {
    if (name === this.item.var && pageIndex === this.page._pageIndex && Number(this.draft) !== Number(value)) this.draft = null;
  }

  cleanup() {
    clearTimeout(this.saveTimer);
    super.cleanup();
  }
}
