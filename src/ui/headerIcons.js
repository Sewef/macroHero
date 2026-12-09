import { createElement, RefreshCw, SlidersHorizontal } from 'lucide';

export function mountHeaderIcons() {
  for (const [id, icon, name] of [
    ['reloadBtn', RefreshCw, 'refresh-cw'],
    ['configBtn', SlidersHorizontal, 'sliders-horizontal'],
  ]) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.replaceChildren(createElement(icon, {
      class: `lucide lucide-${name}`, width: 18, height: 18, 'stroke-width': 1.8, 'aria-hidden': 'true',
    }));
  }
}