import { html, render, nothing } from 'lit';
import { ComponentRegistry } from '../ui/ComponentRegistry.js';
import { splitDisplayText } from '../ui/displayBindings.js';
import { getScopeValues } from '../variableScope.js';
import { deepClone } from '../utils.js';
import runtimeStyles from '../style.css?inline';

const designStyles = `
  :host { display: block; width: 100%; color: var(--mh-text); color-scheme: var(--mh-color-scheme); }
  .design-content { height: auto; min-height: var(--design-height); overflow: visible; }
  [data-preview-path] { cursor: pointer; }
  [data-preview-path]:hover { outline: 1px solid var(--mh-accent); outline-offset: 1px; }
  [data-preview-path][data-design-selected] { outline: 2px solid var(--mh-accent); outline-offset: 1px; }
  [data-preview-path].design-drop-target { outline: 2px dashed var(--mh-cyan); outline-offset: 2px; }
  [data-design-empty] { min-height: 32px; outline: 1px dashed var(--mh-border-light); }
  [data-preview-path].mh-layout-divider { position: relative; }
  [data-preview-path].mh-layout-divider::before { content: ''; position: absolute; inset: -6px 0; }
  .design-empty-page { color: var(--mh-text-label); font-size: var(--font-xs); }
`;

let activeHost;

export function mountDesignContent(host, config, pageIndex, selection, labelFor) {
  disposeDesignContent();
  activeHost = host;
  const shadow = host.attachShadow({ mode: 'open' });
  const syncTheme = () => {
    host.classList.toggle('light-mode', document.documentElement.classList.contains('light-mode'));
    const theme = getComputedStyle(document.documentElement);
    host.style.setProperty('--mh-accent', theme.getPropertyValue('--mh-accent').trim());
    host.style.setProperty('--mh-accent-hover', theme.getPropertyValue('--mh-accent-hover').trim());
  };
  syncTheme();
  const themeObserver = new MutationObserver(syncTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  host.disposeThemeObserver = () => themeObserver.disconnect();
  host.style.setProperty('--design-height', `${Math.max(240, Number(config.global?.height) || 600)}px`);
  const style = document.createElement('style');
  style.textContent = `${runtimeStyles.replaceAll(':root.light-mode', ':host(.light-mode)').replaceAll(':root', ':host')}\n${designStyles}`;
  const content = document.createElement('main');
  content.className = 'mh-content design-content';
  shadow.append(style, content);

  const page = deepClone(config.pages[pageIndex]);
  const paths = new WeakMap();
  const collect = (items, parent = []) => (items || []).forEach((item, index) => {
    const path = [...parent, index];
    paths.set(item, path);
    collect(item.children, path);
  });
  collect(page.layout);
  const scopes = {
    Global: getScopeValues(config.global),
    Page: getScopeValues(page),
    Pages: Object.fromEntries((config.pages || []).map(candidate => [candidate.id, getScopeValues(candidate)])),
  };
  const services = {
    globalVariables: scopes.Global,
    getVariableScopes: () => scopes,
    evaluateText: text => splitDisplayText(text).map(part => part.text ?? part.source).join(''),
    decorateComponentRoot(element, item) {
      const path = paths.get(item);
      if (!path) return;
      element.dataset.previewPath = path.join('.');
      element.draggable = true;
      element.tabIndex = 0;
      element.setAttribute('aria-label', `${item.type}: ${labelFor(item)}`);
      if (selection?.kind === 'element' && selection.path.join('.') === path.join('.')) element.dataset.designSelected = '';
      if ((['row', 'stack', 'matrix'].includes(item.type) && !item.children?.length)
        || (item.type === 'text' && !(item.content ?? item.text))) element.dataset.designEmpty = '';
    },
    renderChildren(items = [], owner, presentation = {}) {
      return items.map(item => {
        const type = presentation.matrix ? 'matrixButton' : item.type;
        return ComponentRegistry.render(type, item, owner, services, presentation);
      });
    },
  };
  render(page.layout?.length ? services.renderChildren(page.layout, page) : html`<div class="design-empty-page">Empty page</div>`, content);
  return shadow;
}

export function disposeDesignContent(host) {
  host ||= activeHost;
  host?.disposeThemeObserver?.();
  const content = host?.shadowRoot?.querySelector('.design-content');
  if (content) render(nothing, content);
  if (host === activeHost) activeHost = null;
}
