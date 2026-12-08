import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { constrainValue } from './stateBindings.js';
import { isComputed } from '../variableScope.js';
import { UIComponent } from './UIComponent.js';
import { variableStore } from '../stores/VariableStore.js';

export class ValueComponent extends UIComponent {
  render() {
    const variable = this.getVariable(this.item.var);
    if (!variable) return this.missingVariable();
    let value = this.getResolvedValue(this.item.var);
    const status = variableStore.getVariableStatus(this.item.var, this.page._pageIndex);
    const pending = status?.state === 'loading' || (!status && isComputed(this.page, this.item.var) && value === undefined);
    const loading = pending && !(status?.hasResult ?? (value !== undefined));
    const failed = status?.state === 'error';
    const empty = value == null || value === '';
    const displayStatus = failed ? 'error' : pending ? (loading ? 'loading' : 'refreshing') : empty ? 'empty' : 'ready';
    if (typeof value === 'number') value = constrainValue(value, variable);
    return html`<div class="mh-control mh-layout-value" data-status=${displayStatus} aria-busy=${pending ? 'true' : 'false'}
      style=${this.styles()} ${ref(this.attachRoot)}>
      <span class="mh-field-label mh-value-label">${this.text(this.item.label ?? this.item.var)}</span>
      <span class="mh-value-content ${loading ? 'mh-loading' : ''}">${failed ? 'Unavailable' : loading ? 'Loading…' : empty ? 'No data' : String(value)}</span>
      ${failed ? html`<small class="mh-field-error" role="status">${status.message}</small>` : ''}
    </div>`;
  }
}
