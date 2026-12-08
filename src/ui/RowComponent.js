import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';

export class RowComponent extends UIComponent {
  render() {
    return html`<div class="mh-layout-row" style=${this.styles()} ${ref(this.attachRoot)}>${this.services.renderChildren(this.item.children, this.page)}</div>`;
  }
}
