import { normalizeConfig } from '../configSchema.js';
import { resolveVariables } from '../expressionEvaluator.js';
import { initUI, setGlobalVariables } from '../ui.js';

for (const type of ['click', 'contextmenu', 'keydown', 'input', 'change', 'submit']) {
  document.addEventListener(type, event => {
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

function applyPreviewTheme(theme) {
  document.documentElement.classList.toggle('light-mode', Boolean(theme?.light));
  for (const [name, value] of [['--mh-accent', theme?.accent], ['--mh-accent-hover', theme?.accentHover]]) {
    if (value) document.documentElement.style.setProperty(name, value);
    else document.documentElement.style.removeProperty(name);
  }
}

window.addEventListener('message', async event => {
  if (event.source !== window.parent || event.origin !== window.location.origin) return;
  if (event.data?.type === 'macrohero.preview.theme') {
    applyPreviewTheme(event.data.theme);
    return;
  }
  if (event.data?.type !== 'macrohero.preview') return;
  const config = normalizeConfig(event.data.config);
  const index = event.data.pageIndex;
  if (!config.pages[index]) return;
  applyPreviewTheme(event.data.theme);
  const globals = await resolveVariables(config.global, {}, null, null, { scope: 'global' });
  initUI(config, { initialPage: index });
  setGlobalVariables(globals);
});
