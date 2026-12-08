import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { live } from 'lit/directives/live.js';
import { isComputed } from '../variableScope.js';
import { UIComponent } from './UIComponent.js';

export class CheckboxComponent extends UIComponent {
  render() {
    if (!this.getVariable(this.item.var)) return this.missingVariable();
    const toggle = this.item.type === 'toggle';
    const input = html`<input type="checkbox" class=${toggle ? 'mh-toggle-input' : 'mh-checkbox-field'}
      .checked=${live(Boolean(this.getResolvedValue(this.item.var, false)))}
      ?disabled=${isComputed(this.page, this.item.var)}
      @change=${event => this.change(event.currentTarget.checked)}>`;
    return html`<label class="mh-control mh-choice ${toggle ? 'mh-layout-toggle' : 'mh-layout-checkbox'}"
      style=${this.styles()} ${ref(this.attachRoot)}>
      ${toggle ? html`<span class="mh-toggle-switch">${input}<span class="mh-toggle-slider"></span></span>` : input}
      <span class="mh-choice-text">${this.text(this.item.label ?? this.item.var)}</span>
    </label>`;
  }

  async change(value) {
    try {
      await this.commitVariableChange(this.item.var, value, { onupdateCommands: this.item.onupdate });
    } catch (error) { this.handleError('Checkbox', error); }
  }
}
