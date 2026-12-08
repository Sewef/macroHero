import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { live } from 'lit/directives/live.js';
import { isComputed } from '../variableScope.js';
import { UIComponent } from './UIComponent.js';

export class DropdownComponent extends UIComponent {
  render() {
    if (!this.getVariable(this.item.var)) return this.missingVariable();
    const options = this.getOptions();
    const label = this.text(this.item.label ?? this.item.var);
    const current = String(this.getResolvedValue(this.item.var, '') ?? '');
    return html`<div class="mh-control mh-layout-dropdown" style=${this.styles()} ${ref(this.attachRoot)}>
      <span class="mh-field-label mh-dropdown-label">${label}</span>
      <select class="mh-field-input mh-dropdown-select" aria-label=${label}
        ?disabled=${isComputed(this.page, this.item.var)} @change=${event => this.handleSelectChange(event.currentTarget)}>
        ${options.length ? options.map(option => {
          const value = typeof option === 'string' ? option : (option.value ?? option.label ?? '');
          const label = typeof option === 'string' ? option : (option.label ?? option.value ?? '');
          return html`<option value=${String(value)} .selected=${live(current === String(value))}>${label}</option>`;
        }) : html`<option disabled>No options available</option>`}
      </select>
    </div>`;
  }

  getOptions() {
    const options = this.item.optionsVar ? this.getResolvedValue(this.item.optionsVar, []) : this.item.options;
    return Array.isArray(options) ? options : [];
  }

  async handleSelectChange(input) {
    try {
      await this.commitVariableChange(this.item.var, input.value, {
        onupdateCommands: this.item.onupdate,
      });
    } catch (error) { this.handleError('Dropdown', error); }
  }
}
