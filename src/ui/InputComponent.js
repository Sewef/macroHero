import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { live } from 'lit/directives/live.js';
import { isComputed } from '../variableScope.js';
import { UIComponent } from './UIComponent.js';

export class InputComponent extends UIComponent {
  constructor(...args) {
    super(...args);
    this.draft = null;
    this.updateTimer = null;
  }

  render() {
    if (!this.getVariable(this.item.var)) return this.missingVariable();
    const label = this.text(this.item.label ?? this.item.var);
    return html`<div class="mh-control mh-layout-input" style=${this.styles()} ${ref(this.attachRoot)}>
      <span class="mh-field-label mh-input-label">${label}</span>
      <input type="text" class="mh-field-input mh-input-field" placeholder=${this.item.placeholder ?? 'Enter value'}
        aria-label=${label}
        ?disabled=${isComputed(this.page, this.item.var)}
        .value=${live(String(this.draft ?? this.getResolvedValue(this.item.var, '') ?? ''))}
        @input=${event => this.handleInputChange(event.currentTarget, false)}
        @change=${event => this.handleInputChange(event.currentTarget, true)}
        @blur=${event => this.handleInputChange(event.currentTarget, true)}>
    </div>`;
  }

  async handleInputChange(input, commit = true) {
    const value = input.value;
    this.draft = value;
    clearTimeout(this.updateTimer);
    const save = async () => {
      this.updateTimer = null;
      try {
        if (value !== String(this.getResolvedValue(this.item.var, '') ?? '')) {
          await this.commitVariableChange(this.item.var, value, { onupdateCommands: this.item.onupdate });
        }
      } catch (error) { this.handleError('Input', error); }
      this.draft = null;
      this.requestUpdate();
    };
    if (commit) await save();
    else if (this.item.onupdate?.length) this.updateTimer = setTimeout(save, 500);
  }

  variableChanged(name, value, pageIndex) {
    if (name === this.item.var && pageIndex === this.page._pageIndex && value !== this.draft) this.draft = null;
  }

  cleanup() {
    clearTimeout(this.updateTimer);
    super.cleanup();
  }
}
