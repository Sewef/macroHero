import { html } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { UIComponent } from './UIComponent.js';
import { richContent } from './richContent.js';

export class TextComponent extends UIComponent {
  render() {
    const raw = this.item.content ?? this.item.text ?? '';
    const text = this.text(raw);
    return html`<div class="mh-layout-text" style=${this.styles()} ${ref(this.attachRoot)}>${richContent(raw, text)}</div>`;
  }
}
