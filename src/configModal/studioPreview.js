import { normalizeConfig } from '../configSchema.js';
import { resolveVariables } from '../expressionEvaluator.js';
import { initUI, setGlobalVariables } from '../ui.js';

for (const type of ['click', 'contextmenu', 'keydown', 'input', 'change', 'submit']) {
  document.addEventListener(type, event => {
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

window.addEventListener('message', async event => {
  if (event.source !== window.parent || event.origin !== window.location.origin || event.data?.type !== 'macrohero.preview') return;
  const config = normalizeConfig(event.data.config);
  const index = event.data.pageIndex;
  if (!config.pages[index]) return;
  document.documentElement.classList.toggle('light-mode', Boolean(event.data.theme?.light));
  if (event.data.theme?.accent) document.documentElement.style.setProperty('--mh-accent', event.data.theme.accent);
  if (event.data.theme?.accentHover) document.documentElement.style.setProperty('--mh-accent-hover', event.data.theme.accentHover);
  const globals = await resolveVariables(config.global, {}, null, null, { scope: 'global' });
  initUI(config, { initialPage: index });
  setGlobalVariables(globals);
});