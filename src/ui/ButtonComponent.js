import { html, nothing } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';

export class ButtonComponent extends UIComponent {
  constructor(...args) {
    super(...args);
    this.busy = false;
    this.error = null;
  }

  render() {
    const item = this.item;
    const matrix = this.presentation.matrix || item.type === 'matrixButton';
    const actionable = item.onclick?.length || item.onrightclick?.length;
    const icon = item.icon;
    const iconIsUrl = icon && (icon.startsWith('http') || icon.includes('.'));
    const color = this.color();
    const borderColor = matrix ? this.color(item.borderColor ?? '') : undefined;
    const styles = matrix ? {
      '--matrix-button-color': color ? contrastColor(color) : undefined,
      '--matrix-button-background': color,
      '--matrix-button-outline': borderColor || color,
    } : {};
    return html`<button type="button"
      class=${matrix ? `mh-action mh-matrix-button ${this.presentation.rectangle ? 'mh-matrix-button--rect' : ''}` : 'mh-action mh-layout-button'}
      style=${this.styles(styles)} ${ref(this.attachRoot)}
      data-variant=${item.variant || 'default'} data-state=${this.busy ? 'loading' : this.error ? 'error' : 'idle'}
      title=${this.error || (!actionable ? 'No action configured' : '')}
      ?disabled=${this.busy || !actionable} aria-busy=${this.busy ? 'true' : 'false'}
      @click=${() => this.runCommands(item.onclick)}
      @contextmenu=${event => {
        if (item.onrightclick?.length) { event.preventDefault(); this.runCommands(item.onrightclick); }
      }}>
      ${this.busy ? html`<span class="mh-spinner" aria-hidden="true"></span>` : nothing}
      ${matrix && icon ? (iconIsUrl
        ? html`<img class="mh-matrix-icon mh-matrix-icon-img" src=${icon} alt="">`
        : html`<span class="mh-matrix-icon">${icon}</span>`) : nothing}
      ${matrix ? html`<span class="mh-matrix-label">${this.text(item.label ?? '')}</span>` : this.text(item.label ?? 'Button')}
    </button>`;
  }

  async runCommands(commands) {
    if (!commands?.length || this.busy) return;
    this.busy = true;
    this.error = null;
    this.requestUpdate();
    const label = this.text(this.item.label ?? 'Action');
    try {
      await this.services.handleButtonClick(commands, this.page, this.services.globalVariables,
        null, this.page._pageIndex ?? 0);
      // State writes are already persisted by the executor. A button does not
      // change the project definition and must not serialize it on each click.
      await this.services.broadcastConfigUpdated();
    } catch (error) { this.error = error?.message || String(error); this.handleError(label, error); }
    finally { this.busy = false; this.requestUpdate(); }
  }

}

function contrastColor(color) {
  let rgb;
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    const expanded = hex.length === 3 ? [...hex].map(char => char + char).join('') : hex;
    rgb = expanded.match(/.{2}/g)?.slice(0, 3).map(value => parseInt(value, 16));
  } else if (color.startsWith('rgb')) rgb = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!rgb || rgb.length !== 3 || rgb.some(value => !Number.isFinite(value))) return 'black';
  return (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) > 127.5 ? 'black' : 'white';
}
