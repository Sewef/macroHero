import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';

export class StackComponent extends UIComponent {
  render() {
    return html`<div class="mh-layout-stack ${this.item.border ? 'mh-layout-stack--bordered' : ''}"
      style=${this.styles({ flex: this.item.flex })} ${ref(this.attachRoot)}>
      ${this.services.renderChildren(this.item.children, this.page)}
    </div>`;
  }
}
