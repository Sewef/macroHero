import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';

export class MatrixComponent extends UIComponent {
  render() {
    return html`<div class="mh-layout-matrix ${this.item.border ? 'mh-bordered' : ''}"
      style=${this.styles({ '--matrix-columns': this.item.columns, flex: this.item.flex })}
      ${ref(this.attachRoot)}>
      ${this.services.renderChildren(this.item.children, this.page, { matrix: true, rectangle: this.item.buttonShape === 'rectangle' })}
    </div>`;
  }
}
