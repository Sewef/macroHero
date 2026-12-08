import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';

export class TitleComponent extends UIComponent {
  render() {
    return html`<h3 class="mh-layout-title" style=${this.styles()} ${ref(this.attachRoot)}>${this.text(this.item.text ?? '')}</h3>`;
  }
}
