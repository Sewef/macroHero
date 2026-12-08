import { html, render, nothing } from 'lit';

let host;
let timer;
let generation = 0;

function close() {
  generation++;
  clearTimeout(timer);
  if (host) { render(nothing, host); host.hidden = true; }
}

export function showFeedback(message, kind = 'info') {
  if (typeof document === 'undefined') return;
  clearTimeout(timer);
  if (!host) {
    host = document.createElement('div');
    host.id = 'uiFeedback';
    host.className = 'mh-feedback';
    document.body.appendChild(host);
  }
  const token = ++generation;
  host.hidden = false;
  render(html`<div class="mh-feedback-message" data-kind=${kind} role=${kind === 'error' ? 'alert' : 'status'}>
    ${kind === 'loading' ? html`<span class="mh-spinner" aria-hidden="true"></span>` : nothing}
    <span>${message}</span>
    <button type="button" class="mh-feedback-dismiss" aria-label="Dismiss message" @click=${close}>×</button>
  </div>`, host);
  if (kind === 'success') timer = setTimeout(close, 2500);
  return token;
}

export function beginAction(label) {
  const token = showFeedback(`${label} — Running…`, 'loading');
  return {
    success() { if (token === generation) showFeedback(`${label} — Done`, 'success'); },
    error(error) { if (token === generation) showFeedback(`${label} — ${error?.message || String(error)}`, 'error'); },
  };
}

export function disposeFeedback() {
  close();
  host?.remove();
  host = null;
}
