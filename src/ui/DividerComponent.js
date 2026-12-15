import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';

export class DividerComponent extends UIComponent {
  render() {
    const { height, margin, style } = this.item;
    const color = this.color();
    return html`<div class="mh-layout-divider" role="separator" ${ref(this.attachRoot)} style=${this.styles({
      '--divider-color': color || (style ? 'var(--mh-accent)' : undefined),
      '--divider-height': height,
      '--divider-margin': margin || (this.item.color || height || style ? 'var(--spacing-md) 0' : undefined),
      '--divider-style': style,
    })}></div>`;
  }
}
