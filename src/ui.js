/** Lit owns navigation and layout DOM; the variable engine owns runtime values. */
import { html, render, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import OBR from '@owlbear-rodeo/sdk';
import { variableStore } from './stores/VariableStore.js';
import { ComponentRegistry } from './ui/ComponentRegistry.js';
import { componentDependencies, displayDependencies } from './ui/displayBindings.js';
import { evaluateDisplayText } from './ui/evaluateDisplayText.js';
import { getVariableNames, isComputed } from './variableScope.js';
import { restoreRuntimeState } from './config.js';
import { handleButtonClick } from './executor.js';
import { resolveAllPageVariables, resolveVariables } from './expressionEvaluator.js';
import { disposeTooltips } from './ui/tooltips.js';
import { navigateTabs } from './ui/tabNavigation.js';
import { createDebugLogger } from './debugMode.js';
import { bindMacroHeroRuntime } from './commands/integrations/MacroHero.js';

const logger = createDebugLogger('ui');
let config = null;
let currentPage = null;
let globalVariables = {};
let services = null;
let renderScheduled = false;
const scrollPositions = new Map();
let refreshing = false;
let sessionTitle;
const sessionPageTitles = new Map();
let unbindMacroHero;

function pageTitle(page) {
  return sessionPageTitles.get(page.id) ?? page.title ?? page.label ?? `Page ${config.pages.indexOf(page) + 1}`;
}

function sheetTitle() { return sessionTitle ?? (config.global?.title || 'Macro Hero'); }

function renderSheetTitle() {
  const title = document.querySelector('.mh-title');
  if (title) {
    title.textContent = sheetTitle();
    title.title = sheetTitle();
  }
}

function requirePage(pageId) {
  const page = typeof pageId === 'string' && config.pages.find(page => page.id === pageId);
  if (!page) throw new Error(`MacroHero: unknown page ID ${String(pageId)}`);
  return page;
}

function requireTitle(title) {
  if (typeof title !== 'string') throw new TypeError('MacroHero: title must be a string');
  return title;
}

function bindSheetHelpers() {
  unbindMacroHero = bindMacroHeroRuntime({
    getPage: () => config.pages[currentPage]?.id ?? null,
    getPages: () => config.pages.map(page => ({ id: page.id, title: pageTitle(page) })),
    async setPage(pageId) {
      const page = requirePage(pageId);
      await selectPage(config.pages.indexOf(page));
      return page.id;
    },
    getTitle: sheetTitle,
    setTitle(title) {
      sessionTitle = requireTitle(title);
      renderSheetTitle();
      return sessionTitle;
    },
    getPageTitle: pageId => pageTitle(requirePage(pageId)),
    setPageTitle(pageId, title) {
      const page = requirePage(pageId);
      sessionPageTitles.set(page.id, requireTitle(title));
      renderPageButtons();
      return title;
    },
  });
}

async function broadcastConfigUpdated() {
  try {
    await OBR.broadcast.sendMessage('macrohero.config.updated', { savedFromUI: true }, { destination: 'LOCAL' });
  } catch (error) { logger.warn('Failed to broadcast config update:', error); }
}

export function setGlobalVariables(values) {
  globalVariables = values;
  variableStore.setGlobalVariablesResolved(values);
}

function buildVariableScopes(page) {
  return {
    Global: { ...globalVariables, ...variableStore.globalVariablesResolved },
    Page: variableStore.getPageVariablesResolved(page._pageIndex ?? config.pages.indexOf(page)),
    Pages: variableStore.getPagesResolved(),
  };
}

function evaluateText(raw, page) {
  return evaluateDisplayText(raw, buildVariableScopes(page));
}

function createServices() {
  const context = {
    config,
    get globalVariables() { return globalVariables; },
    broadcastConfigUpdated,
    handleButtonClick,
    evaluateText,
    getVariableScopes: buildVariableScopes,
    renderChildren(items = [], page, presentation = {}) {
      return repeat(items || [], item => item.id || item, item => {
        const type = presentation.matrix ? 'matrixButton' : item.type;
        return ComponentRegistry.render(type, item, page, context, presentation);
      });
    },

  };
  return context;
}

export function initUI(cfg, { initialPage = 0 } = {}) {
  disposeUI();
  config = cfg;
  variableStore.setConfig(cfg);
  services = createServices();
  currentPage = cfg.pages?.length ? Math.min(Math.max(0, initialPage), cfg.pages.length - 1) : null;
  bindSheetHelpers();
  renderConfigUI();
  document.getElementById('loadingOverlay')?.classList.add('hidden');
  document.getElementById('content')?.classList.remove('hidden');
}

function renderPageButtons() {
  const bar = document.getElementById('pageBar');
  render(html`${config.pages?.length ? repeat(config.pages, page => page.id, (page, index) => html`
    <button type="button" id=${`mh-tab-${page.id}`} class="tab ${index === currentPage ? 'active' : ''}" role="tab"
      tabindex=${index === currentPage ? '0' : '-1'} aria-controls="content" title=${pageTitle(page)}
      aria-selected=${index === currentPage ? 'true' : 'false'} @click=${() => selectPage(index)}>
      ${pageTitle(page)}
    </button>`) : html`<i>No pages</i>`}`, bar);
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', 'Pages');
  bar.onkeydown = navigateTabs;
}

function rememberScroll() {
  const page = config?.pages?.[currentPage];
  if (page) scrollPositions.set(page.id, document.getElementById('content').scrollTop);
}

async function selectPage(index) {
  if (!config?.pages?.[index] || index === currentPage) return;
  rememberScroll();
  currentPage = index;
  renderPageButtons();
  await renderPageContent(config.pages[index]);
}

function collectLayoutVariableTargets(page, pageIndex) {
  const targets = new Set();
  const pages = new Map(config.pages.map((candidate, index) => [candidate.id || `page_${index + 1}`, candidate]));
  const pageKey = page.id || `page_${pageIndex + 1}`;
  const addDependency = dependency => {
    if (dependency.startsWith('Global.')) return;
    const [scope, name] = dependency.split('.');
    if (dependency === 'Pages.*') {
      for (const [key, candidate] of pages) for (const name of getVariableNames(candidate)) targets.add(`${key}.${name}`);
    } else if (name === '*') {
      for (const name of getVariableNames(pages.get(scope))) targets.add(`${scope}.${name}`);
    } else if (pages.has(scope)) targets.add(dependency);
  };
  const visit = item => {
    for (const dependency of componentDependencies(item, pageKey)) addDependency(dependency);
    for (const dependency of displayDependencies(item.tooltip, pageKey)) addDependency(dependency);
    (item.children || []).forEach(visit);
  };
  (page.layout || []).forEach(visit);
  return targets;
}

async function renderPageContent(page) {
  const container = document.getElementById('content');
  const pageIndex = config.pages.indexOf(page);
  page._pageIndex = pageIndex;
  variableStore.setCurrentPage(pageIndex);
  container.setAttribute('role', 'tabpanel');
  container.setAttribute('tabindex', '0');
  container.setAttribute('aria-labelledby', `mh-tab-${page.id}`);
  const values = variableStore.getPageVariablesResolved(pageIndex);
  page._resolved = Object.fromEntries(getVariableNames(page)
    .filter(name => !isComputed(page, name) || values[name] !== undefined)
    .map(name => [name, values[name]]));

  // Key the page boundary, retain every block DOM node within that page.
  render(html`${repeat([page], candidate => candidate, candidate =>
    html`${candidate.layout?.length ? services.renderChildren(candidate.layout, candidate)
      : html`<div class="mh-empty-state"><h2>This page is empty</h2><p>Open settings to add components.</p></div>`}`)}`, container);
  const scrollTop = scrollPositions.get(page.id) || 0;
  container.scrollTop = scrollTop;
  requestAnimationFrame(() => { if (config?.pages?.[currentPage] === page) container.scrollTop = scrollTop; });
  const targets = collectLayoutVariableTargets(page, pageIndex);
  if (!targets.size) return [];
  try {
    await resolveAllPageVariables(config, globalVariables, targets);
    return [...targets].flatMap(target => {
      const [pageId, name] = target.split('.');
      const index = config.pages.findIndex(candidate => candidate.id === pageId);
      const status = variableStore.getVariableStatus(name, index);
      return status?.state === 'error' ? [new Error(status.message)] : [];
    });
  } catch (error) {
    logger.error('Visible variable resolution failed:', error);
    return [error];
  }
}

export async function reloadCurrentPage() {
  if (refreshing || currentPage === null || !config?.pages?.[currentPage]) return;
  refreshing = true;
  rememberScroll();
  const button = document.getElementById('reloadBtn');
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.removeAttribute('data-state');
    button.title = 'Refresh values';
  }
  try {
    const errors = await renderPageContent(config.pages[currentPage]);
    if (errors.length) throw errors[0];
  }
  catch (error) {
    logger.error('Failed to refresh values:', error);
    if (button) { button.dataset.state = 'error'; button.title = `Refresh values: ${error?.message || String(error)}`; }
  }
  finally {
    refreshing = false;
    if (button) { button.disabled = false; button.setAttribute('aria-busy', 'false'); }
  }
}

export function renderConfigUI() {
  if (renderScheduled) return;
  renderScheduled = true;
  queueMicrotask(() => {
    renderScheduled = false;
    if (!config) return;
    renderSheetTitle();
    renderPageButtons();
    if (currentPage !== null && config.pages[currentPage]) renderPageContent(config.pages[currentPage]);
    else render(html`<div class="mh-empty-state"><h2>Your workspace is empty</h2>
      <p>Open settings to create your first page.</p>
      <button type="button" class="mh-action mh-layout-button" @click=${() => document.getElementById('configBtn')?.click()}>Open settings</button>
    </div>`, document.getElementById('content'));
  });
}

export async function updateConfig(newConfig) {
  const selectedId = config?.pages?.[currentPage]?.id;
  rememberScroll();
  config = newConfig;
  sessionTitle = undefined;
  sessionPageTitles.clear();
  await restoreRuntimeState(config);
  variableStore.setConfig(config);
  services = createServices();
  const values = await resolveVariables(config.global, config.global?._resolved || {}, null, null, { scope: 'global' });
  setGlobalVariables(values);
  config._resolvedGlobal = values;
  const selectedIndex = config.pages.findIndex(page => page.id === selectedId);
  currentPage = selectedIndex >= 0 ? selectedIndex : (config.pages.length ? 0 : null);
  renderConfigUI();
}

export function disposeUI() {
  unbindMacroHero?.();
  unbindMacroHero = null;
  sessionTitle = undefined;
  sessionPageTitles.clear();
  for (const id of ['content', 'pageBar']) {
    const container = document.getElementById(id);
    if (container) render(nothing, container);
  }
  disposeTooltips();
  scrollPositions.clear();
  config = null;
  currentPage = null;
  services = null;
}
