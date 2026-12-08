import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { constrainValue } from './stateBindings.js';
import { isComputed } from '../variableScope.js';
import { UIComponent } from './UIComponent.js';

export class ValueComponent extends UIComponent {
  render() {
    const variable = this.getVariable(this.item.var);
    if (!variable) return this.missingVariable();
    let value = this.getResolvedValue(this.item.var);
    const loading = isComputed(this.page, this.item.var) && value === undefined;
    if (typeof value === 'number') value = constrainValue(value, variable);
    return html`<div class="mh-control mh-layout-value"
      style=${this.styles()} ${ref(this.attachRoot)}>
      <span class="mh-field-label mh-value-label">${this.text(this.item.label ?? this.item.var)}</span>
      <span class="mh-value-content ${loading ? 'mh-loading' : ''}">${loading ? '' : (value ?? 'N/A')}</span>
    </div>`;
  }
}
