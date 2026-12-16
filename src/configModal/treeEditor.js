/**
 * Visual page builder for MacroHero configs.
 *
 * This editor intentionally edits the canonical v3 shape:
 * - state: mutable persisted inputs
 * - computed: derived expressions
 * - layout: UI components
 *
 * These declarations are also used directly by the runtime.
 */

import { addTrackedListener, dedentCommandList } from './utils.js';
import { normalizePageId } from '../configSchema.js';
import { getStateDefault } from '../variableScope.js';
import { deepClone } from '../utils.js';
import { enhanceCodeEditors } from './codeEditors.js';
import { mountDesignContent, disposeDesignContent } from './designRenderer.js';
import { displayDependencies, scriptDependencies, scriptReferencesIdentifier, splitDisplayText } from '../ui/displayBindings.js';
import { createElement, Columns3, Rows3, Grid3X3, MousePointer2, Hash, TextCursorInput, ToggleLeft, SquareCheck, List, Minus, Type, Text, Square, Play, Copy, Trash2, ArrowUp, ArrowDown, CornerUpLeft, GripVertical, ChevronDown, ChevronRight, ZoomIn, ZoomOut, Maximize2 } from 'lucide';
import { enhanceForm, setFieldError, clearFieldError, clearFormErrors } from './formFeedback.js';

let _inspectorDirty = false;
let _config = null;
let _selectedPageIndex = null;
let _onConfigChange = null;
let _selection = { kind: 'page' };
let _activeWorkspace = 'screen-layout';
const _collapsedBuilderPaths = new Set();
const _collapsedExplorerBranches = new Set();
const _expandedObjectPages = new Set();
const _builderDragControllers = new WeakMap();
let _tooltipsInstalled = false;
let _tooltipEl = null;
let _projectSearchQuery = '';
let _historyUndo = [];
let _historyRedo = [];
let _lastHistorySnapshot = '';
let _historyRestoring = false;
let _inspectorWidth = 320;
let _draggedElement = null;
let _dropTarget = null;
let _designDrag = null;
let _designZoom = null;
let _suppressBuilderClickUntil = 0;
let _previewResizeObserver = null;
let _closePreviewOverlay = null;
let _latestProjectIssues = [];
let _pageIdRenames = {};
let _savedPageIds = new Set();

const HISTORY_LIMIT = 100;

const MUTABLE_BIND_TYPES = new Set(['input', 'counter', 'checkbox', 'toggle', 'dropdown']);
const READ_BIND_TYPES = new Set(['value']);
const CONTAINER_TYPES = new Set(['row', 'stack', 'matrix']);
const DESIGN_TOOLS = [
  { label: 'Layout', items: [
    { type: 'row', label: 'Row', icon: Columns3 }, { type: 'stack', label: 'Stack', icon: Rows3 },
    { type: 'matrix', label: 'Matrix', icon: Grid3X3 },
  ] },
  { label: 'Controls', items: [
    { type: 'button', label: 'Button', icon: MousePointer2 }, { type: 'matrixButton', label: 'Tile', icon: Square },
    { type: 'input', label: 'Input', icon: TextCursorInput }, { type: 'counter', label: 'Counter', icon: Hash },
    { type: 'toggle', label: 'Toggle', icon: ToggleLeft }, { type: 'checkbox', label: 'Checkbox', icon: SquareCheck },
    { type: 'dropdown', label: 'Dropdown', icon: List },
  ] },
  { label: 'Content', items: [
    { type: 'value', label: 'Value', icon: Hash }, { type: 'title', label: 'Title', icon: Type },
    { type: 'text', label: 'Text', icon: Text }, { type: 'divider', label: 'Divider', icon: Minus },
  ] },
];

function _icon(icon, size = 16) {
  return createElement(icon, { width: size, height: size, 'aria-hidden': 'true' }).outerHTML;
}

export function initEditor(config, onChange) {
  _setInspectorDirty(false);
  _config = config;
  _pageIdRenames = {};
  _savedPageIds = new Set((config.pages || []).map(page => page.id));
  _expandedObjectPages.clear();
  if (config.pages?.[0]?.id) _expandedObjectPages.add(config.pages[0].id);
  _onConfigChange = onChange;
  _ensureConfigShape();
  _installTooltips();
  _resetHistory();
  _installStudioControls();

  const addPageBtn = document.getElementById('addPageBtn');
  if (addPageBtn) { addPageBtn.onclick = _addPage; addPageBtn.disabled = false; }

  const addGlobalVarBtn = document.getElementById('addGlobalVariableBtn');
  if (addGlobalVarBtn) addGlobalVarBtn.onclick = () => _selectVariable('global', 'state', null);

  const projectSettingsNav = document.getElementById('projectSettingsNav');
  if (projectSettingsNav) { projectSettingsNav.onclick = () => { _showProjectSettings(); if (_activeWorkspace === 'project') _setNarrowView('workspace'); }; projectSettingsNav.disabled = false; }

  const globalVariablesNav = document.getElementById('globalVariablesNav');
  if (globalVariablesNav) { globalVariablesNav.onclick = () => { _showGlobalVariablesWorkspace(); if (_activeWorkspace === 'variables') _setNarrowView('workspace'); }; globalVariablesNav.disabled = false; }

  renderSidebar();
  if (_config.pages?.length) {
    _selectPage(0);
  } else {
    _showProjectSettings();
  }
}

export function rerenderEditor(config) {
  _setInspectorDirty(false);
  _config = config;
  _ensureConfigShape();
  _resetHistory();
  renderSidebar();
  if (_activeWorkspace === 'project') {
    _showProjectSettings();
  } else if (_activeWorkspace === 'variables') {
    _showGlobalVariablesWorkspace();
  } else if (_activeWorkspace === 'screen-variables' && _selectedPageIndex !== null && _config.pages?.[_selectedPageIndex]) {
    renderPageVariablesPanel(_selectedPageIndex);
  } else if (_activeWorkspace === 'page-hooks' && _selectedPageIndex !== null && _config.pages?.[_selectedPageIndex]) {
    renderPageHooksPanel(_selectedPageIndex);
  } else if (_selectedPageIndex !== null && _config.pages?.[_selectedPageIndex]) {
    renderPagePanel(_selectedPageIndex);
  } else if (_config.pages?.length) {
    _selectPage(0);
  } else {
    _selectedPageIndex = null;
    _selection = { kind: 'page' };
    const container = document.getElementById('pageEditorContainer');
    if (container) container.innerHTML = _emptyState('Select or create a page');
  }
}

export function buildConfigFromEditor() {
  if (!applyPendingInspectorChanges()) throw new Error('Correct the highlighted fields before continuing.');
  _syncGlobalFields();
  return {
    schemaVersion: _config.schemaVersion,
    global: deepClone(_config.global || {}),
    pages: deepClone(_config.pages || []),
  };
}

export function getPageIdRenames(config) {
  const ids = new Set((config.pages || []).map(page => page.id));
  return Object.fromEntries(Object.entries(_pageIdRenames).filter(([previous, next]) => previous !== next && ids.has(next)));
}

export function renderSidebar() {
  const sidebar = document.querySelector('.sidebar-body');
  const scrollTop = sidebar?.scrollTop || 0;
  _latestProjectIssues = _collectProjectIssues();
  _renderGlobalFields();
  _renderGlobalVariables();
  _renderPageList();
  document.getElementById('projectSettingsNav')?.classList.toggle('active', _activeWorkspace === 'project');
  document.getElementById('globalVariablesNav')?.classList.toggle('active', _activeWorkspace === 'variables');
  _renderProjectSearchResults();
  _updateValidationUI(_latestProjectIssues);
  if (sidebar) sidebar.scrollTop = scrollTop;
}

function _installStudioControls() {
  document.querySelectorAll('.narrow-view-switch [data-narrow-view]').forEach(button => {
    button.onclick = () => _setNarrowView(button.dataset.narrowView);
    button.disabled = false;
  });
  const search = document.getElementById('projectSearch');
  if (search && !search.dataset.bound) {
    search.dataset.bound = 'true';
    addTrackedListener(search, 'input', () => {
      _projectSearchQuery = search.value.trim().toLowerCase();
      _renderProjectSearchResults();
    });
  }
  for (const [buttonId, targetId, key, label] of [
    ['toggleApplication', 'projectTreeContent', 'application', 'application'],
    ['toggleGlobalVariables', 'globalVariablesList', 'global', 'global variables'],
    ['togglePages', 'pagesListSidebar', 'pages', 'pages'],
  ]) {
    const button = document.getElementById(buttonId);
    const target = document.getElementById(targetId);
    if (!button || !target) continue;
    const update = () => {
      const collapsed = _collapsedExplorerBranches.has(key);
      target.hidden = collapsed;
      button.setAttribute('aria-expanded', String(!collapsed));
      button.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${label}`);
      button.title = button.getAttribute('aria-label');
      button.firstElementChild.textContent = collapsed ? '▸' : '▾';
    };
    button.onclick = () => { _toggleExplorerBranch(key); update(); };
    update();
    button.disabled = false;
  }

  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  if (undoBtn) undoBtn.onclick = _undo;
  if (redoBtn) redoBtn.onclick = _redo;

  const sidebar = document.querySelector('.editor-sidebar');
  const layout = document.querySelector('.editor-layout');
  const handle = document.getElementById('explorerResizeHandle');
  const collapse = document.getElementById('collapseExplorerBtn');
  const expand = document.getElementById('expandExplorerBtn');
  try {
    const savedExplorerWidth = Number(localStorage.getItem('macrohero.studio.explorerWidth'));
    const savedInspectorWidth = Number(localStorage.getItem('macrohero.studio.inspectorWidth'));
    if (sidebar && savedExplorerWidth) sidebar.style.flexBasis = `${Math.min(520, Math.max(210, savedExplorerWidth))}px`;
    if (savedInspectorWidth) _inspectorWidth = Math.min(620, Math.max(260, savedInspectorWidth));
  } catch { /* storage is optional */ }
  const setExplorerCollapsed = collapsed => {
    layout?.classList.toggle('explorer-collapsed', collapsed);
    if (expand) expand.hidden = !collapsed;
    if (collapse) collapse.setAttribute('aria-expanded', String(!collapsed));
  };
  if (collapse) collapse.onclick = () => setExplorerCollapsed(true);
  if (expand) expand.onclick = () => setExplorerCollapsed(false);

  if (handle && sidebar && !handle.dataset.bound) {
    handle.dataset.bound = 'true';
    addTrackedListener(handle, 'pointerdown', event => {
      event.preventDefault();
      handle.setPointerCapture?.(event.pointerId);
      const startX = event.clientX;
      const startWidth = sidebar.getBoundingClientRect().width;
      const move = moveEvent => {
        const width = Math.min(520, Math.max(210, startWidth + moveEvent.clientX - startX));
        sidebar.style.flexBasis = `${width}px`;
      };
      const stop = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', stop);
        try { localStorage.setItem('macrohero.studio.explorerWidth', String(sidebar.getBoundingClientRect().width)); } catch { /* ignore */ }
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', stop, { once: true });
    });
  }

  if (!document.documentElement.dataset.studioKeysBound) {
    document.documentElement.dataset.studioKeysBound = 'true';
    addTrackedListener(window, 'keydown', event => {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        _setNarrowView('explorer');
        search?.focus();
        search?.select();
        return;
      }
      if (!modifier || !document.getElementById('editor-tab')?.classList.contains('active')) return;
      if (event.key.toLowerCase() === 'z' && !event.shiftKey) {
        event.preventDefault();
        _undo();
      } else if (event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey)) {
        event.preventDefault();
        _redo();
      }
    });
  }
}

function _toggleExplorerBranch(key) {
  if (_collapsedExplorerBranches.has(key)) _collapsedExplorerBranches.delete(key);
  else _collapsedExplorerBranches.add(key);
}

function _setNarrowView(view) {
  const editor = document.getElementById('editor-tab');
  if (!editor) return;
  if (view === 'explorer') {
    editor.querySelector('.editor-layout')?.classList.remove('explorer-collapsed');
    const expand = document.getElementById('expandExplorerBtn');
    if (expand) expand.hidden = true;
  }
  editor.dataset.narrowView = view;
  editor.querySelectorAll('.narrow-view-switch [data-narrow-view]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.narrowView === view));
  });
}

function _updateNarrowViews() {
  const editor = document.getElementById('editor-tab');
  if (!editor) return;
  const properties = editor.querySelector('.narrow-view-switch [data-narrow-view="properties"]');
  const preview = editor.querySelector('.narrow-view-switch [data-narrow-view="preview"]');
  if (properties) properties.disabled = !editor.querySelector('#propertyPanel');
  if (preview) preview.disabled = !editor.querySelector('.design-surface');
  if ((editor.dataset.narrowView === 'properties' && properties?.disabled)
    || (editor.dataset.narrowView === 'preview' && preview?.disabled)) _setNarrowView('workspace');
}

function _installInspectorControls(container) {
  const shell = container?.querySelector('.builder-shell');
  const handle = shell?.querySelector('[data-inspector-resize]');
  if (!shell || !handle) return;
  shell.style.setProperty('--inspector-width', `${_inspectorWidth}px`);

  handle.onpointerdown = event => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = _inspectorWidth;
    const move = moveEvent => {
      _inspectorWidth = Math.min(620, Math.max(260, startWidth + startX - moveEvent.clientX));
      shell.style.setProperty('--inspector-width', `${_inspectorWidth}px`);
    };
    const stop = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', stop);
      try { localStorage.setItem('macrohero.studio.inspectorWidth', String(_inspectorWidth)); } catch { /* ignore */ }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', stop, { once: true });
  };
}

function _historySnapshot() {
  return JSON.stringify({
    schemaVersion: _config?.schemaVersion,
    global: _config?.global || {},
    pages: _config?.pages || [],
    pageIdRenames: _pageIdRenames,
  });
}

function _resetHistory() {
  _historyUndo = [];
  _historyRedo = [];
  _lastHistorySnapshot = _historySnapshot();
  _updateHistoryControls();
}

function _recordHistory() {
  const next = _historySnapshot();
  if (_historyRestoring || next === _lastHistorySnapshot) return;
  if (_lastHistorySnapshot) _historyUndo.push(_lastHistorySnapshot);
  if (_historyUndo.length > HISTORY_LIMIT) _historyUndo.shift();
  _historyRedo = [];
  _lastHistorySnapshot = next;
  _updateHistoryControls();
}

function _undo() {
  if (!_historyUndo.length) return;
  const previous = _historyUndo.pop();
  _historyRedo.push(_lastHistorySnapshot);
  _restoreHistorySnapshot(previous);
}

function _redo() {
  if (!_historyRedo.length) return;
  const next = _historyRedo.pop();
  _historyUndo.push(_lastHistorySnapshot);
  _restoreHistorySnapshot(next);
}

function _restoreHistorySnapshot(snapshot) {
  _historyRestoring = true;
  try {
    const { pageIdRenames, ...config } = JSON.parse(snapshot);
    _pageIdRenames = pageIdRenames || {};
    _config = config;
    if (_selection.kind === 'element') _selection = { kind: 'page' };
    _ensureConfigShape();
    _lastHistorySnapshot = _historySnapshot();
    if (_selectedPageIndex !== null && !_config.pages?.[_selectedPageIndex]) {
      _selectedPageIndex = _config.pages?.length ? _config.pages.length - 1 : null;
    }
    renderSidebar();
    _renderActiveWorkspace();
    if (_onConfigChange) _onConfigChange(_config);
  } finally {
    _historyRestoring = false;
    _updateHistoryControls();
  }
}

function _updateHistoryControls() {
  const undo = document.getElementById('undoBtn');
  const redo = document.getElementById('redoBtn');
  if (undo) undo.disabled = _historyUndo.length === 0;
  if (redo) redo.disabled = _historyRedo.length === 0;
}

function _renderActiveWorkspace() {
  if (_activeWorkspace === 'project') _showProjectSettings();
  else if (_activeWorkspace === 'variables') _showGlobalVariablesWorkspace();
  else if (_activeWorkspace === 'screen-variables' && _selectedPageIndex !== null) renderPageVariablesPanel(_selectedPageIndex);
  else if (_activeWorkspace === 'page-hooks' && _selectedPageIndex !== null) renderPageHooksPanel(_selectedPageIndex);
  else if (_selectedPageIndex !== null) renderPagePanel(_selectedPageIndex);
  else _showProjectSettings();
}

function _renderProjectSearchResults() {
  const resultsHost = document.getElementById('projectSearchResults');
  const tree = document.querySelector('.project-tree-section');
  if (!resultsHost || !tree) return;
  const query = _projectSearchQuery;
  resultsHost.hidden = !query;
  tree.hidden = Boolean(query);
  if (!query) {
    resultsHost.replaceChildren();
    return;
  }

  const results = [];
  const addVariableResults = (scope, owner, scopeLabel) => {
    ['state', 'computed'].forEach(kind => {
      Object.keys(scope?.[kind] || {}).forEach(name => {
        if (`${name} ${kind} ${scopeLabel}`.toLowerCase().includes(query)) {
          results.push({ kind: 'variable', owner, varKind: kind, name, label: name, meta: `${scopeLabel} · ${kind}` });
        }
      });
    });
  };
  addVariableResults(_config.global, 'global', 'Global');
  (_config.pages || []).forEach((page, pageIndex) => {
    if (`${page.label} ${page.id}`.toLowerCase().includes(query)) {
      results.push({ kind: 'screen', pageIndex, label: page.label, meta: `Page · ${page.id}` });
    }
    addVariableResults(page, pageIndex, page.label || `Page ${pageIndex + 1}`);
    (page.hooks || []).forEach((hook, hookIndex) => {
      const searchText = `${hook?.id || ''} ${hook?.label || ''} ${hook?.watch || ''} ${hook?.condition || ''} ${(hook?.commands || []).join(' ')}`;
      if (searchText.toLowerCase().includes(query)) {
        results.push({
          kind: 'hook',
          pageIndex,
          hookIndex,
          label: hook?.label || hook?.id || `Event ${hookIndex + 1}`,
          meta: `${page.label} · event`,
        });
      }
    });
    _walkLayout(page.layout, (item, path) => {
      const label = _blockLabel(item);
      if (`${item.type} ${label} ${item.var || ''}`.toLowerCase().includes(query)) {
        results.push({ kind: 'component', pageIndex, path, label, meta: `${page.label} · ${item.type}` });
      }
    });
  });

  resultsHost.innerHTML = results.length
    ? results.slice(0, 60).map((result, index) => `<button type="button" class="project-search-result" data-result-index="${index}">
        <span class="tree-icon">${result.kind === 'variable' ? 'V' : result.kind === 'screen' ? '▤' : result.kind === 'hook' ? 'E' : 'C'}</span>
        <span><strong>${_esc(result.label)}</strong><small>${_esc(result.meta)}</small></span>
      </button>`).join('')
    : '<div class="project-search-empty">No matching page, variable, event, or component.</div>';

  resultsHost.querySelectorAll('[data-result-index]').forEach(button => {
    button.onclick = () => {
      const result = results[Number(button.dataset.resultIndex)];
      if (!result) return;
      const search = document.getElementById('projectSearch');
      if (search) search.value = '';
      _projectSearchQuery = '';
      if (result.kind === 'variable') _selectVariable(result.owner, result.varKind, result.name);
      else if (result.kind === 'screen') _selectPage(result.pageIndex);
      else if (result.kind === 'hook') _selectHook(result.pageIndex, result.hookIndex);
      else {
        _selectPage(result.pageIndex);
        _focusElementPath(result.pageIndex, result.path);
      }
    };
  });
}

function _ensureConfigShape() {
  if (!_config.global) _config.global = {};
  if (!_config.global.state) _config.global.state = {};
  if (!_config.global.computed) _config.global.computed = {};
  delete _config.global.variables;

  if (!Array.isArray(_config.pages)) _config.pages = [];
  _config.pages.forEach((page, index) => {
    if (!page.id) page.id = _uniquePageId(normalizePageId(page.label || `page_${index + 1}`));
    if (!page.label) page.label = `Page ${index + 1}`;
    page.id = _uniquePageId(normalizePageId(page.id, `page_${index + 1}`), page);
    if (!page.state) page.state = {};
    if (!page.computed) page.computed = {};
    delete page.variables;
    if (!Array.isArray(page.hooks)) page.hooks = [];
    if (!Array.isArray(page.layout)) page.layout = [];
  });
}

function _syncGlobalFields() {
  if (!_config.global) _config.global = {};
  const title = document.getElementById('globalTitle');
  const width = document.getElementById('globalWidth');
  const height = document.getElementById('globalHeight');
  if (title) _config.global.title = title.value || 'Macro Hero';
  if (width) _config.global.width = parseInt(width.value) || 600;
  if (height) _config.global.height = parseInt(height.value) || 600;
}

function _renderGlobalFields() {
  const t = document.getElementById('globalTitle');
  const w = document.getElementById('globalWidth');
  const h = document.getElementById('globalHeight');
  if (t) t.value = _config?.global?.title || '';
  if (w) w.value = _config?.global?.width || 600;
  if (h) h.value = _config?.global?.height || 600;
}

function _renderGlobalVariables() {
  const container = document.getElementById('globalVariablesList');
  if (!container) return;
  const scope = _config.global || {};
  container.innerHTML = _renderVariableGroups(scope, 'global', true);
  _attachVariableActions(container, 'global');
  container.querySelectorAll('[data-explorer-group]').forEach(button => {
    button.onclick = () => {
      const key = button.dataset.explorerGroup;
      _toggleExplorerBranch(key);
      const sidebar = document.querySelector('.sidebar-body');
      const scrollTop = sidebar?.scrollTop || 0;
      _renderGlobalVariables();
      container.querySelector(`[data-explorer-group="${key}"]`)?.focus({ preventScroll: true });
      if (sidebar) sidebar.scrollTop = scrollTop;
    };
  });
  const count = document.getElementById('globalVariablesCount');
  if (count) count.textContent = String(Object.keys(scope.state || {}).length + Object.keys(scope.computed || {}).length);
}

function _showProjectSettings() {
  if (!applyPendingInspectorChanges()) return;
  _disposeDesignPreview();
  _activeWorkspace = 'project';
  _selection = { kind: 'project' };
  renderSidebar();

  const container = document.getElementById('pageEditorContainer');
  if (!container) return;
  const global = _config.global || {};
  container.innerHTML = `
    <div class="workspace-page settings-workspace">
      <header class="workspace-header">
        <div>
          <span class="workspace-kicker">Application</span>
          <h3>Project settings</h3>
          <p>Window identity and dimensions shared by every page.</p>
        </div>
      </header>
      <div class="workspace-content narrow-content">
        <section class="settings-card">
          <div class="settings-card-head">
            <span class="tree-icon tree-icon-screen">◆</span>
            <div><strong>Macro window</strong><small>General runtime settings</small></div>
          </div>
          <div class="input-group">
            <label for="globalTitle">Window title</label>
            <input type="text" id="globalTitle" value="${_attr(global.title || 'Macro Hero')}" />
          </div>
          <div class="row-2">
            <div class="input-group">
              <label for="globalWidth">Width</label>
              <input type="number" id="globalWidth" min="240" value="${_attr(global.width || 600)}" />
            </div>
            <div class="input-group">
              <label for="globalHeight">Height</label>
              <input type="number" id="globalHeight" min="240" value="${_attr(global.height || 600)}" />
            </div>
          </div>
        </section>
      </div>
    </div>`;
  _updateNarrowViews();

  ['globalTitle', 'globalWidth', 'globalHeight'].forEach(id => {
    addTrackedListener(document.getElementById(id), 'input', () => {
      _syncGlobalFields();
      _notify();
    });
  });
  enhanceForm(document.getElementById('configForm'));
}

function _showGlobalVariablesWorkspace() {
  if (!applyPendingInspectorChanges()) return;
  _disposeDesignPreview();
  _activeWorkspace = 'variables';
  if (_selection.kind !== 'variable' || _selection.owner !== 'global') {
    _selection = { kind: 'variables' };
  }
  renderSidebar();

  const container = document.getElementById('pageEditorContainer');
  if (!container) return;
  const global = _config.global || {};
  const stateCount = Object.keys(global.state || {}).length;
  const computedCount = Object.keys(global.computed || {}).length;

  container.innerHTML = `
    <div class="builder-shell variables-workspace">
      <section class="builder-main">
        <header class="workspace-header">
          <div>
            <span class="workspace-kicker">Application</span>
            <h3>Global variables</h3>
            <p>Values available to every page and every script.</p>
          </div>
          <div class="workspace-summary">${stateCount + computedCount} variables</div>
        </header>
        <div class="workspace-content variables-workspace-content">
          <section class="variable-table-card">
            <div class="variable-table-head">
              <div><strong>State</strong><small>Stored values that controls and scripts may update</small></div>
              <button type="button" class="btn-small" data-action="addGlobalState">+ State</button>
            </div>
            <div id="globalStateWorkspace" class="variable-table"></div>
          </section>
          <section class="variable-table-card">
            <div class="variable-table-head">
              <div><strong>Computed</strong><small>Read-only expressions recalculated from other values</small></div>
              <button type="button" class="btn-small" data-action="addGlobalComputed">+ Computed</button>
            </div>
            <div id="globalComputedWorkspace" class="variable-table"></div>
          </section>
        </div>
      </section>
      <div class="panel-resize-handle inspector-resize-handle" data-inspector-resize role="separator" aria-label="Resize inspector"></div>
      <aside class="inspector-column">
        <div id="propertyPanel" class="property-panel"></div>
      </aside>
    </div>`;

  _installInspectorControls(container);
  const stateList = document.getElementById('globalStateWorkspace');
  const computedList = document.getElementById('globalComputedWorkspace');
  stateList.innerHTML = _renderVariableList(global, 'global', 'state');
  computedList.innerHTML = _renderVariableList(global, 'global', 'computed');
  _attachVariableActions(stateList, 'global');
  _attachVariableActions(computedList, 'global');
  container.querySelector('[data-action="addGlobalState"]').onclick = () => _selectVariable('global', 'state', null);
  container.querySelector('[data-action="addGlobalComputed"]').onclick = () => _selectVariable('global', 'computed', null);

  const propertyPanel = document.getElementById('propertyPanel');
  if (_selection.kind === 'variable') {
    _renderPropertyPanel();
  } else {
    propertyPanel.innerHTML = `<div class="property-empty property-placeholder">
      <span class="tree-icon tree-icon-variable">V</span>
      <strong>Select a variable</strong>
      <small>Its value, limits, or expression will appear here.</small>
    </div>`;
  }
  enhanceForm(document.getElementById('configForm'));
  _updateNarrowViews();
}

function _renderPageList() {
  const container = document.getElementById('pagesListSidebar');
  if (!container) return;
  container.querySelectorAll('.explorer-builder').forEach(builder => _builderDragControllers.get(builder)?.abort());
  const pages = _config?.pages || [];
  if (pages.length === 0) {
    container.innerHTML = '<div class="tree-empty">No pages</div>';
    return;
  }
  container.innerHTML = pages.map((page, i) => {
    const selected = i === _selectedPageIndex;
    const active = selected && (_activeWorkspace.startsWith('screen-') || _activeWorkspace === 'page-hooks') ? 'active' : '';
    const layoutActive = selected && _activeWorkspace === 'screen-layout' ? 'active' : '';
    const variablesActive = selected && _activeWorkspace === 'screen-variables' ? 'active' : '';
    const hooksActive = selected && _activeWorkspace === 'page-hooks' ? 'active' : '';
    const collapsed = _collapsedExplorerBranches.has(`page:${page.id}`);
    const objectsOpen = _expandedObjectPages.has(page.id);
    return `<div class="page-tree-screen ${active}">
      <div class="page-item-sidebar ${active}" data-page-index="${i}">
      <button type="button" class="tree-disclosure" data-action="togglePageBranch" data-index="${i}" aria-controls="pageTreeViews${i}" aria-expanded="${!collapsed}" aria-label="${collapsed ? 'Expand' : 'Collapse'} ${_attr(page.label || `Page ${i + 1}`)}" title="${collapsed ? 'Expand' : 'Collapse'} ${_attr(page.label || `Page ${i + 1}`)}"><span aria-hidden="true">${collapsed ? '▸' : '▾'}</span></button>
      <button type="button" class="page-tree-open" aria-label="Open page ${_attr(page.label || `Page ${i + 1}`)}" ${active ? 'aria-current="page"' : ''}>
        <span class="tree-icon tree-icon-page">▤</span>
        <span class="page-item-sidebar-name">${_esc(page.label || `Page ${i + 1}`)}</span>
        <span class="tree-issue-badge" data-page-issues="${i}" hidden>0</span>
      </button>
      <div class="page-item-sidebar-actions">
        <button type="button" class="btn-icon" data-action="movePage" data-dir="-1" data-index="${i}" title="Up" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="btn-icon" data-action="movePage" data-dir="1" data-index="${i}" title="Down" ${i === pages.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="btn-icon btn-danger" data-action="deletePage" data-index="${i}" title="Delete">x</button>
      </div>
      </div>
      <div id="pageTreeViews${i}" class="page-tree-views" ${collapsed ? 'hidden' : ''}>
        <button type="button" class="page-tree-view ${variablesActive}" data-page-index="${i}" data-workspace="variables">
          <span class="tree-view-icon">V</span><span>Variables</span>
          <span class="tree-issue-badge" data-page-variable-issues="${i}" hidden>0</span>
          <span class="tree-count">${Object.keys(page.state || {}).length + Object.keys(page.computed || {}).length}</span>
        </button>
        <div class="project-tree-disclosure-row">
          <button type="button" class="tree-disclosure" data-action="toggleObjects" data-index="${i}" aria-controls="pageObjects${i}" aria-expanded="${objectsOpen}" aria-label="${objectsOpen ? 'Collapse' : 'Expand'} objects in ${_attr(page.label || `Page ${i + 1}`)}" title="${objectsOpen ? 'Collapse' : 'Expand'} objects in ${_attr(page.label || `Page ${i + 1}`)}">${_icon(objectsOpen ? ChevronDown : ChevronRight, 14)}</button>
          <button type="button" class="page-tree-view ${layoutActive}" data-page-index="${i}" data-workspace="layout">
            <span class="tree-view-icon">▦</span><span>Interface</span>
            <span class="tree-issue-badge" data-page-layout-issues="${i}" hidden>0</span>
            <span class="tree-count">${(page.layout || []).length}</span>
          </button>
        </div>
        <div id="pageObjects${i}" ${objectsOpen ? '' : 'hidden'}><div class="explorer-layout-header"><span>Objects</span>
          <button type="button" class="tree-disclosure" data-action="collapseAll" data-index="${i}" title="Collapse all objects" aria-label="Collapse all objects">${_icon(ChevronRight, 14)}</button>
          <button type="button" class="tree-disclosure" data-action="expandAll" data-index="${i}" title="Expand all objects" aria-label="Expand all objects">${_icon(ChevronDown, 14)}</button></div>
          <div ${selected ? 'id="pageBuilder"' : ''} data-builder-page="${i}" class="page-builder explorer-builder ${layoutActive ? '' : 'is-inactive'}" role="tree" aria-label="${_attr(page.label || `Page ${i + 1}`)} interface hierarchy"></div></div>
        <button type="button" class="page-tree-view ${hooksActive}" data-page-index="${i}" data-workspace="hooks">
          <span class="tree-view-icon">E</span><span>Events</span>
          <span class="tree-issue-badge" data-page-hook-issues="${i}" hidden>0</span>
          <span class="tree-count">${(page.hooks || []).length}</span>
        </button>
      </div>
    </div>`;
  }).join('');

  container.querySelectorAll('.page-item-sidebar').forEach(item => {
    addTrackedListener(item, 'click', e => {
      if (e.target.closest('.page-item-sidebar-actions')) return;
      _selectPage(parseInt(item.dataset.pageIndex));
    });
  });

  container.querySelectorAll('.page-tree-view').forEach(item => {
    addTrackedListener(item, 'click', e => {
      e.stopPropagation();
      const index = parseInt(item.dataset.pageIndex);
      if (item.dataset.workspace === 'variables') _selectPageVariables(index);
      else if (item.dataset.workspace === 'hooks') _selectPageHooks(index);
      else _selectPage(index);
    });
  });

  container.querySelectorAll('[data-action]').forEach(btn => {
    addTrackedListener(btn, 'click', e => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.index);
      if (btn.dataset.action === 'togglePageBranch') {
        _toggleExplorerBranch(`page:${pages[idx].id}`);
        const sidebar = document.querySelector('.sidebar-body');
        const scrollTop = sidebar?.scrollTop || 0;
        _renderPageList();
        container.querySelector(`[data-action="togglePageBranch"][data-index="${idx}"]`)?.focus({ preventScroll: true });
        if (sidebar) sidebar.scrollTop = scrollTop;
      }
      if (btn.dataset.action === 'toggleObjects') {
        if (_expandedObjectPages.has(pages[idx].id)) _expandedObjectPages.delete(pages[idx].id);
        else _expandedObjectPages.add(pages[idx].id);
        const sidebar = document.querySelector('.sidebar-body');
        const scrollTop = sidebar?.scrollTop || 0;
        _renderPageList();
        container.querySelector(`[data-action="toggleObjects"][data-index="${idx}"]`)?.focus({ preventScroll: true });
        if (sidebar) sidebar.scrollTop = scrollTop;
      }
      if (btn.dataset.action === 'collapseAll') _setAllBuilderCollapsed(idx, true);
      if (btn.dataset.action === 'expandAll') _setAllBuilderCollapsed(idx, false);
      if (btn.dataset.action === 'deletePage') _deletePage(idx);
      if (btn.dataset.action === 'movePage') _movePage(idx, parseInt(btn.dataset.dir));
    });
  });
  pages.forEach((page, pageIndex) => { if (_expandedObjectPages.has(page.id)) _renderBuilder(pageIndex); });
}

function _selectPage(index) {
  if (!applyPendingInspectorChanges()) return false;
  _activeWorkspace = 'screen-layout';
  _selectedPageIndex = index;
  if (_config.pages?.[index]?.id) _expandedObjectPages.add(_config.pages[index].id);
  _selection = { kind: 'page' };
  renderSidebar();
  renderPagePanel(index);
  _setNarrowView('workspace');
  return true;
}

function _selectPageVariables(index) {
  if (!applyPendingInspectorChanges()) return;
  _activeWorkspace = 'screen-variables';
  _selectedPageIndex = index;
  _selection = { kind: 'page-variables' };
  renderSidebar();
  renderPageVariablesPanel(index);
  _setNarrowView('workspace');
}

function _selectPageHooks(index) {
  if (!applyPendingInspectorChanges()) return;
  _activeWorkspace = 'page-hooks';
  _selectedPageIndex = index;
  _selection = { kind: 'page-hooks' };
  renderSidebar();
  renderPageHooksPanel(index);
  _setNarrowView('workspace');
}

export function renderPagePanel(pageIndex) {
  const container = document.getElementById('pageEditorContainer');
  if (!container) return;
  const page = _config?.pages?.[pageIndex];
  if (!page) {
    container.innerHTML = _emptyState('Invalid page');
    return;
  }
  _activeWorkspace = 'screen-layout';

  container.innerHTML = `
    <div class="builder-shell design-shell">
      <section class="builder-main">
        <div class="page-panel-header builder-header">
          <div class="input-group page-field">
            <label>Page label</label>
            <input type="text" id="pageLabelInput" value="${_attr(page.label || '')}" placeholder="Page name" />
          </div>
          <div class="input-group page-field">
            <label>Page ID <small>Pages.${_esc(page.id || '')}</small></label>
            <input type="text" id="pageIdInput" value="${_attr(page.id || '')}" placeholder="page_id" />
          </div>
          <button type="button" class="btn-small design-preview-button" data-action="expandPreview" title="Open runtime preview">${_icon(Play)}<span>Preview</span></button>
        </div>

        <div class="page-section builder-layout-section">
          <div class="design-palette" role="toolbar" aria-label="Insert components">
            ${DESIGN_TOOLS.map(group => `<div class="design-palette-group"><span class="design-palette-label">${group.label}</span>
              <div class="design-palette-items">${group.items.map(item => `<button type="button" class="design-tool" draggable="true" data-insert-type="${item.type}" title="Insert ${item.label}">${_icon(item.icon)}<span>${item.label}</span></button>`).join('')}</div></div>`).join('')}
          </div>
          <div class="design-selection-bar">
            <nav id="builderBreadcrumb" class="builder-breadcrumb" aria-label="Selected element path"></nav>
            <div class="design-actions" role="toolbar" aria-label="Selected component actions">
              <button type="button" class="design-icon-button" data-design-action="parent" title="Select parent" aria-label="Select parent">${_icon(CornerUpLeft)}</button>
              <button type="button" class="design-icon-button" data-design-action="up" title="Move earlier" aria-label="Move earlier">${_icon(ArrowUp)}</button>
              <button type="button" class="design-icon-button" data-design-action="down" title="Move later" aria-label="Move later">${_icon(ArrowDown)}</button>
              <button type="button" class="design-icon-button" data-design-action="duplicate" title="Duplicate" aria-label="Duplicate">${_icon(Copy)}</button>
              <button type="button" class="design-icon-button danger" data-design-action="delete" title="Delete" aria-label="Delete">${_icon(Trash2)}</button>
            </div>
          </div>
          <div id="pagePreview" class="page-preview design-surface" aria-label="Page design surface"></div>
          <div class="design-status"><span id="designSelectionStatus">Page</span><span>${Number(_config.global?.width) || 600} × ${Number(_config.global?.height) || 600}</span>
            <div class="design-zoom" role="group" aria-label="Canvas zoom">
              <button type="button" class="design-icon-button" data-design-zoom="out" title="Zoom out" aria-label="Zoom out">${_icon(ZoomOut, 14)}</button>
              <output id="designZoomValue" aria-label="Zoom level">100%</output>
              <button type="button" class="design-icon-button" data-design-zoom="in" title="Zoom in" aria-label="Zoom in">${_icon(ZoomIn, 14)}</button>
              <button type="button" class="design-icon-button" data-design-zoom="fit" title="Fit to width" aria-label="Fit to width">${_icon(Maximize2, 14)}</button>
            </div>
          </div>
        </div>
      </section>
      <div class="panel-resize-handle inspector-resize-handle" data-inspector-resize role="separator" aria-label="Resize inspector"></div>
      <aside class="inspector-column">
        <div id="propertyPanel" class="property-panel"></div>
      </aside>
    </div>`;

  _installInspectorControls(container);
  addTrackedListener(document.getElementById('pageLabelInput'), 'input', e => {
    page.label = e.target.value;
    _renderPageList();
    _notify();
  });
  addTrackedListener(document.getElementById('pageIdInput'), 'change', e => {
    const previousId = page.id;
    const nextId = _uniquePageId(normalizePageId(e.target.value, page.id || `page_${pageIndex + 1}`), page);
    if (previousId !== nextId) {
      _renamePageIdReferences(previousId, nextId);
      if (_collapsedExplorerBranches.has(`page:${previousId}`)) _collapsedExplorerBranches.add(`page:${nextId}`);
      if (_expandedObjectPages.has(previousId)) _expandedObjectPages.add(nextId);
      const original = Object.keys(_pageIdRenames).find(id => _pageIdRenames[id] === previousId);
      if (original) _pageIdRenames[original] = nextId;
      else if (_savedPageIds.has(previousId)) _pageIdRenames[previousId] = nextId;
    }
    page.id = nextId;
    e.target.value = page.id;
    _notify();
    renderPagePanel(pageIndex);
  });

  container.querySelector('[data-action="expandPreview"]').onclick = () => _openPreviewOverlay(pageIndex);
  container.querySelectorAll('[data-insert-type]').forEach(button => {
    button.onclick = () => _insertDesignElement(pageIndex, button.dataset.insertType);
    button.ondragstart = event => {
      _designDrag = { type: button.dataset.insertType };
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('text/plain', button.dataset.insertType);
    };
    button.ondragend = () => { _designDrag = null; _clearDesignDropTargets(document.getElementById('pagePreview')); };
  });
  container.querySelectorAll('[data-design-action]').forEach(button => {
    button.onclick = () => _runDesignAction(pageIndex, button.dataset.designAction);
  });
  container.querySelectorAll('[data-design-zoom]').forEach(button => {
    button.onclick = () => {
      const current = Number(document.querySelector('#pagePreview .preview-fit-stage')?.style.getPropertyValue('--preview-scale')) || 1;
      _designZoom = button.dataset.designZoom === 'fit' ? null
        : Math.max(0.25, Math.min(2, Math.round((current + (button.dataset.designZoom === 'in' ? 0.1 : -0.1)) * 100) / 100));
      _renderPreview(pageIndex);
    };
  });

  _renderPreview(pageIndex);
  _renderBuilder(pageIndex);
  _renderPropertyPanel();
  enhanceForm(document.getElementById('configForm'));
}

function renderPageVariablesPanel(pageIndex) {
  const container = document.getElementById('pageEditorContainer');
  const page = _config.pages?.[pageIndex];
  if (!container || !page) return;
  _disposeDesignPreview();

  _activeWorkspace = 'screen-variables';
  const stateCount = Object.keys(page.state || {}).length;
  const computedCount = Object.keys(page.computed || {}).length;
  container.innerHTML = `
    <div class="builder-shell variables-workspace page-variables-workspace">
      <section class="builder-main">
        <header class="workspace-header">
          <div>
            <span class="workspace-kicker">${_esc(page.label || `Page ${pageIndex + 1}`)}</span>
            <h3>Page variables</h3>
            <p>Values and expressions scoped to this page · <code>Pages.${_esc(page.id)}.variable</code></p>
          </div>
          <div class="workspace-summary">${stateCount + computedCount} variables</div>
        </header>
        <div class="workspace-content variables-workspace-content">
          <section class="variable-table-card">
            <div class="variable-table-head">
              <div><strong>State</strong><small>Stored values that controls and scripts may update</small></div>
              <button type="button" class="btn-small" data-action="addPageState">+ State</button>
            </div>
            <div id="pageStateWorkspace" class="variable-table"></div>
          </section>
          <section class="variable-table-card">
            <div class="variable-table-head">
              <div><strong>Computed</strong><small>Read-only expressions recalculated from other values</small></div>
              <button type="button" class="btn-small" data-action="addPageComputed">+ Computed</button>
            </div>
            <div id="pageComputedWorkspace" class="variable-table"></div>
          </section>
        </div>
      </section>
      <div class="panel-resize-handle inspector-resize-handle" data-inspector-resize role="separator" aria-label="Resize inspector"></div>
      <aside class="inspector-column">
        <div id="propertyPanel" class="property-panel"></div>
      </aside>
    </div>`;

  _installInspectorControls(container);
  const stateList = document.getElementById('pageStateWorkspace');
  const computedList = document.getElementById('pageComputedWorkspace');
  stateList.innerHTML = _renderVariableList(page, pageIndex, 'state');
  computedList.innerHTML = _renderVariableList(page, pageIndex, 'computed');
  _attachVariableActions(stateList, pageIndex);
  _attachVariableActions(computedList, pageIndex);
  container.querySelector('[data-action="addPageState"]').onclick = () => _selectVariable(pageIndex, 'state', null);
  container.querySelector('[data-action="addPageComputed"]').onclick = () => _selectVariable(pageIndex, 'computed', null);

  const propertyPanel = document.getElementById('propertyPanel');
  if (_selection.kind === 'variable' && Number(_selection.owner) === pageIndex) {
    _renderPropertyPanel();
  } else {
    propertyPanel.innerHTML = `<div class="property-empty property-placeholder">
      <span class="tree-icon tree-icon-variable">V</span>
      <strong>Select a variable</strong>
      <small>Its value, limits, or expression will appear here.</small>
    </div>`;
  }
  enhanceForm(document.getElementById('configForm'));
}

function renderPageHooksPanel(pageIndex) {
  const container = document.getElementById('pageEditorContainer');
  const page = _config.pages?.[pageIndex];
  if (!container || !page) return;
  _disposeDesignPreview();

  _activeWorkspace = 'page-hooks';
  if (!Array.isArray(page.hooks)) page.hooks = [];
  container.innerHTML = `
    <div class="builder-shell variables-workspace hooks-workspace">
      <section class="builder-main">
        <header class="workspace-header">
          <div>
            <span class="workspace-kicker">${_esc(page.label || `Page ${pageIndex + 1}`)}</span>
            <h3>Page events</h3>
            <p>Metadata observers executed with <code>Event</code>, <code>Page</code>, <code>Pages</code>, and <code>Global</code>.</p>
          </div>
          <button type="button" class="btn-small" data-action="addHook">+ Event</button>
        </header>
        <div class="workspace-content hooks-workspace-content">
          <section class="variable-table-card">
            <div class="variable-table-head">
              <div><strong>Observers</strong><small>Subscriptions are active while MacroHero is open</small></div>
              <span>${page.hooks.length}</span>
            </div>
            <div id="pageHooksWorkspace" class="hook-list">
              ${page.hooks.length ? page.hooks.map((hook, hookIndex) => _renderHookRow(pageIndex, hook, hookIndex)).join('') : '<div class="tree-empty compact-empty">No events</div>'}
            </div>
          </section>
        </div>
      </section>
      <div class="panel-resize-handle inspector-resize-handle" data-inspector-resize role="separator" aria-label="Resize inspector"></div>
      <aside class="inspector-column">
        <div id="propertyPanel" class="property-panel"></div>
      </aside>
    </div>`;

  _installInspectorControls(container);
  container.querySelector('[data-action="addHook"]').onclick = () => _selectHook(pageIndex, null);
  container.querySelectorAll('.hook-item[data-hook-index]').forEach(row => {
    addTrackedListener(row, 'click', event => {
      if (event.target.closest('[data-action="deleteHook"]')) return;
      _selectHook(pageIndex, Number(row.dataset.hookIndex));
    });
    addTrackedListener(row, 'keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.target.closest('[data-action="deleteHook"]')) return;
      event.preventDefault();
      _selectHook(pageIndex, Number(row.dataset.hookIndex));
    });
  });
  container.querySelectorAll('[data-action="deleteHook"]').forEach(button => {
    addTrackedListener(button, 'click', event => {
      event.stopPropagation();
      _deleteHook(pageIndex, Number(button.dataset.hookIndex));
    });
  });

  const panel = document.getElementById('propertyPanel');
  if (_selection.kind === 'hook' && _selection.pageIndex === pageIndex) {
    _renderPropertyPanel();
  } else {
    panel.innerHTML = `<div class="property-empty property-placeholder">
      <span class="tree-icon">E</span>
      <strong>Select an event</strong>
      <small>Its observer, condition, and commands will appear here.</small>
    </div>`;
  }
  _updateValidationUI();
  enhanceForm(document.getElementById('configForm'));
}

function _renderHookRow(pageIndex, hook, hookIndex) {
  const selected = _selection.kind === 'hook'
    && _selection.pageIndex === pageIndex
    && _selection.hookIndex === hookIndex;
  const hookIssues = _latestProjectIssues.filter(issue => issue.pageIndex === pageIndex && issue.hookIndex === hookIndex);
  return `<div role="button" tabindex="0" class="hook-item ${selected ? 'selected' : ''} ${hookIssues.length ? 'has-issues' : ''}" data-hook-index="${hookIndex}">
    <span class="hook-status ${hook.enabled === false ? 'disabled' : ''}" title="${hook.enabled === false ? 'Disabled' : 'Enabled'}"></span>
    <span class="hook-summary"><strong>${_esc(hook.label || hook.id || `Event ${hookIndex + 1}`)}</strong><small>${_esc(hook.watch || 'No observer')}</small></span>
    <span class="tree-issue-badge" data-hook-issue-page="${pageIndex}" data-hook-issue-index="${hookIndex}" title="${_attr(hookIssues.map(issue => issue.message).join('\n'))}" ${hookIssues.length ? '' : 'hidden'}>${hookIssues.length}</span>
    <button type="button" class="btn-icon btn-danger" data-action="deleteHook" data-hook-index="${hookIndex}" title="Delete">x</button>
  </div>`;
}

function _renderGlobalVariableList(scope, type) {
  return _renderVariableList(scope, 'global', type);
}

function _renderVariableGroups(scope, owner, compact = false) {
  const stateHtml = _renderGlobalVariableList(scope, 'state');
  const computedHtml = _renderGlobalVariableList(scope, 'computed');
  const stateCollapsed = _collapsedExplorerBranches.has('global:state');
  const computedCollapsed = _collapsedExplorerBranches.has('global:computed');
  return `
    <div class="variable-group ${compact ? 'compact' : ''}">
      <div class="variable-bucket">
        <div class="variable-bucket-header">
          <button type="button" class="tree-disclosure" data-explorer-group="global:state" aria-controls="explorerGlobalState" aria-expanded="${!stateCollapsed}" aria-label="${stateCollapsed ? 'Expand' : 'Collapse'} global state" title="${stateCollapsed ? 'Expand' : 'Collapse'} global state"><span aria-hidden="true">${stateCollapsed ? '▸' : '▾'}</span></button>
          <span class="variable-kind">${owner === 'global' ? 'Global' : 'Page'} State ${_infoTip('State values are saved data that can be changed by inputs, counters, toggles, dropdowns, or commands.')}</span>
          <button type="button" class="btn-icon btn-add" data-action="addVar" data-kind="state" data-owner="${owner}" title="Add state">+</button>
        </div>
        <div id="explorerGlobalState" ${stateCollapsed ? 'hidden' : ''}>${stateHtml}</div>
      </div>
      <div class="variable-bucket">
        <div class="variable-bucket-header">
          <button type="button" class="tree-disclosure" data-explorer-group="global:computed" aria-controls="explorerGlobalComputed" aria-expanded="${!computedCollapsed}" aria-label="${computedCollapsed ? 'Expand' : 'Collapse'} global computed" title="${computedCollapsed ? 'Expand' : 'Collapse'} global computed"><span aria-hidden="true">${computedCollapsed ? '▸' : '▾'}</span></button>
          <span class="variable-kind">${owner === 'global' ? 'Global' : 'Page'} Computed ${_infoTip('Computed values are formulas derived from State or other values. They are recalculated and should not be edited directly at runtime.')}</span>
          <button type="button" class="btn-icon btn-add" data-action="addVar" data-kind="computed" data-owner="${owner}" title="Add computed">+</button>
        </div>
        <div id="explorerGlobalComputed" ${computedCollapsed ? 'hidden' : ''}>${computedHtml}</div>
      </div>
    </div>`;
}

function _renderVariableList(scope, owner, kind) {
  const entries = Object.entries(scope?.[kind] || {});
  if (entries.length === 0) return '<div class="tree-empty compact-empty">None</div>';
  return entries.map(([name, entry]) => {
    const desc = kind === 'state' ? _stateDesc(entry) : _computedDesc(entry);
    const usageCount = _variableUsages(owner, name).length;
    const selected = _selection.kind === 'variable'
      && _selection.owner === owner
      && _selection.varKind === kind
      && _selection.name === name
      ? 'selected'
      : '';
    const variableIssues = _latestProjectIssues.filter(issue => (
      String(issue.owner) === String(owner)
      && issue.variableName === name
      && (!issue.varKind || issue.varKind === kind)
    ));
    return `<div class="var-item ${selected} ${variableIssues.length ? 'has-issues' : ''}" data-action="selectVar" data-owner="${owner}" data-kind="${kind}" data-name="${_attr(name)}">
      <span class="var-key">${_esc(name)}</span>
      <span class="var-val" title="${_attr(desc)}">${_esc(_truncate(desc, 30))}</span>
      <span class="variable-usage-count" title="${usageCount} reference${usageCount === 1 ? '' : 's'}">${usageCount}</span>
      <span class="tree-issue-badge variable-issue-badge" data-variable-issue-owner="${_attr(owner)}" data-variable-issue-kind="${_attr(kind)}" data-variable-issue-name="${_attr(name)}" title="${_attr(variableIssues.map(issue => issue.message).join('\n'))}" ${variableIssues.length ? '' : 'hidden'}>${variableIssues.length}</span>
      <div class="var-actions">
        <button type="button" class="btn-icon" data-action="selectVar" data-owner="${owner}" data-kind="${kind}" data-name="${_attr(name)}" title="Edit">E</button>
        <button type="button" class="btn-icon btn-danger" data-action="deleteVar" data-owner="${owner}" data-kind="${kind}" data-name="${_attr(name)}" title="Delete">x</button>
      </div>
    </div>`;
  }).join('');
}

function _attachVariableActions(container, fallbackOwner) {
  if (!container) return;
  container.querySelectorAll('[data-action]').forEach(btn => {
    addTrackedListener(btn, 'click', e => {
      e.stopPropagation();
      const owner = btn.dataset.owner === 'global' ? 'global' : fallbackOwner;
      const kind = btn.dataset.kind;
      const name = btn.dataset.name || null;
      if (btn.dataset.action === 'addVar') _selectVariable(owner, kind, null);
      if (btn.dataset.action === 'selectVar') _selectVariable(owner, kind, name);
      if (btn.dataset.action === 'deleteVar') _deleteVariable(owner, kind, name);
    });
  });
}

function _renderBuilder(pageIndex) {
  const builder = document.querySelector(`[data-builder-page="${pageIndex}"]`);
  if (!builder) return;
  const scrollTop = builder.scrollTop;
  const scrollLeft = builder.scrollLeft;
  const sidebar = document.querySelector('.sidebar-body');
  const sidebarScroll = sidebar?.scrollTop || 0;
  const layout = _config.pages[pageIndex].layout || [];
  builder.innerHTML = layout.length
    ? _renderBlockList(layout, [], pageIndex)
    : '<div class="builder-empty">No elements yet. Add a block above.</div>';
  _attachBuilderActions(builder, pageIndex);
  if (pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout') {
    _attachBuilderDragDrop(builder, pageIndex);
    _renderBuilderBreadcrumb(pageIndex);
    _updateDesignControls(pageIndex);
  }
  builder.scrollTop = scrollTop;
  builder.scrollLeft = scrollLeft;
  if (sidebar) sidebar.scrollTop = sidebarScroll;
}

function _renderBuilderBreadcrumb(pageIndex) {
  const breadcrumb = document.getElementById('builderBreadcrumb');
  if (!breadcrumb) return;
  const path = _selection.kind === 'element' ? _selection.path : [];
  const layout = _config.pages[pageIndex]?.layout || [];
  const parts = path.map((_, index) => {
    const partPath = path.slice(0, index + 1);
    const item = _getNodeAt(layout, partPath);
    return item ? `<button type="button" data-breadcrumb-path="${partPath.join('.')}">${_esc(_blockLabel(item))}</button>` : '';
  });
  breadcrumb.hidden = false;
  breadcrumb.innerHTML = `<button type="button" data-breadcrumb-root>${_esc(_config.pages[pageIndex]?.label || 'Page')}</button>${parts.length ? '<span aria-hidden="true">/</span>' : ''}${parts.join('<span aria-hidden="true">/</span>')}${path.length ? '<button type="button" class="btn-small" data-locate-element>Locate</button>' : ''}`;
  breadcrumb.querySelector('[data-breadcrumb-root]').onclick = () => { _selection = { kind: 'page' }; _refreshLayoutEditor(pageIndex); };
  breadcrumb.querySelectorAll('[data-breadcrumb-path]').forEach(button => {
    button.onclick = () => _focusElementPath(pageIndex, button.dataset.breadcrumbPath.split('.').map(Number));
  });
  const locate = breadcrumb.querySelector('[data-locate-element]');
  if (locate) locate.onclick = () => _focusElementPath(pageIndex, path);
}

function _designInsertionTarget(pageIndex, type) {
  const layout = _config.pages[pageIndex].layout;
  const path = _selection.kind === 'element' ? _selection.path : null;
  const item = path ? _getNodeAt(layout, path) : null;
  let target = item && _isContainer(item)
    ? { parentPath: path, index: (_getChildren(item) || []).length }
    : path && item ? { parentPath: path.slice(0, -1), index: path[path.length - 1] + 1 }
      : { parentPath: [], index: layout.length };
  while (true) {
    const parent = target.parentPath.length ? _getNodeAt(layout, target.parentPath) : null;
    if (_canPlaceInParent({ type }, parent)) return target;
    if (!target.parentPath.length) return null;
    const containerPath = target.parentPath;
    target = { parentPath: containerPath.slice(0, -1), index: containerPath.at(-1) + 1 };
  }
}

function _updateDesignControls(pageIndex) {
  const layout = _config.pages[pageIndex]?.layout;
  if (!layout) return;
  const path = _selection.kind === 'element' ? _selection.path : null;
  const item = path ? _getNodeAt(layout, path) : null;
  document.querySelectorAll('[data-insert-type]').forEach(button => {
    button.disabled = !_designInsertionTarget(pageIndex, button.dataset.insertType);
  });
  const siblings = path ? _getChildArray(layout, path) : null;
  document.querySelectorAll('[data-design-action]').forEach(button => {
    const action = button.dataset.designAction;
    button.disabled = !item || (action === 'up' && path[path.length - 1] === 0)
      || (action === 'down' && path[path.length - 1] === siblings.length - 1);
  });
  const status = document.getElementById('designSelectionStatus');
  if (status) status.textContent = item ? `${item.type} · ${_blockLabel(item)}` : 'Page';
}

function _insertDesignElement(pageIndex, type) {
  const target = _designInsertionTarget(pageIndex, type);
  if (target) _placeDesignElement(pageIndex, type, target.parentPath, target.index);
}

function _placeDesignElement(pageIndex, type, parentPath, index) {
  const layout = _config.pages[pageIndex]?.layout;
  const parent = parentPath.length ? _getNodeAt(layout, parentPath) : null;
  if (!layout || (parentPath.length && !_isContainer(parent)) || !_canPlaceInParent({ type }, parent)) return;
  const items = parent ? _ensureChildren(parent) : layout;
  const position = Math.max(0, Math.min(index, items.length));
  items.splice(position, 0, _defaultElement(type, parent));
  if (parent) _collapsedBuilderPaths.delete(_builderCollapseKey(pageIndex, parentPath));
  _selection = { kind: 'element', path: [...parentPath, position] };
  _notify();
  _refreshLayoutEditor(pageIndex);
}

function _runDesignAction(pageIndex, action) {
  if (_selection.kind !== 'element') return;
  const path = _selection.path;
  if (action === 'parent') {
    _selection = path.length > 1 ? { kind: 'element', path: path.slice(0, -1) } : { kind: 'page' };
    _refreshLayoutEditor(pageIndex);
  } else if (action === 'up') _moveElement(pageIndex, path, -1);
  else if (action === 'down') _moveElement(pageIndex, path, 1);
  else if (action === 'duplicate') _duplicateElement(pageIndex, path);
  else if (action === 'delete') _deleteElement(pageIndex, path);
}

function _renderBlockList(items, parentPath, pageIndex) {
  const zonesAndBlocks = [_renderDropZone(parentPath, 0)];
  items.forEach((item, index) => {
    zonesAndBlocks.push(_renderBlock(item, [...parentPath, index], pageIndex));
    zonesAndBlocks.push(_renderDropZone(parentPath, index + 1));
  });
  return zonesAndBlocks.join('');
}

function _renderDropZone(parentPath, index) {
  return `<div class="builder-drop-zone" data-drop-parent="${parentPath.join('.')}" data-drop-index="${index}" aria-hidden="true"><span>Move here</span></div>`;
}

function _renderPreview(pageIndex) {
  const preview = document.getElementById('pagePreview');
  if (!preview) return;
  const scrollTop = preview.scrollTop;
  const scrollLeft = preview.scrollLeft;
  const previewWidth = Math.max(240, Number(_config.global?.width) || 600);
  const previewHeight = Math.max(240, Number(_config.global?.height) || 600);
  disposeDesignContent(preview.querySelector('.runtime-design-host'));
  preview.style.setProperty('--preview-width', `${previewWidth}px`);
  preview.style.setProperty('--preview-height', `${previewHeight}px`);
  preview.innerHTML = '<div class="preview-fit-stage"><div class="live-preview-surface"><div class="runtime-design-host"></div></div></div>';
  const shadow = mountDesignContent(preview.querySelector('.runtime-design-host'), _config, pageIndex, _selection, _blockLabel);
  _fitPreviewToFrame(preview, previewWidth, previewHeight);
  _attachPreviewActions(preview, pageIndex, shadow);
  preview.scrollTop = scrollTop;
  preview.scrollLeft = scrollLeft;
}

function _fitPreviewToFrame(preview, previewWidth, previewHeight) {
  const stage = preview.querySelector('.preview-fit-stage');
  const surface = stage?.querySelector('.live-preview-surface');
  if (!stage || !surface) return;

  const fit = () => {
    if (preview.clientWidth <= 32) return;
    const availableWidth = Math.max(1, preview.clientWidth - 32);
    const scale = _designZoom ?? Math.min(1, availableWidth / previewWidth);
    surface.style.width = `${previewWidth}px`;
    surface.style.minHeight = `${previewHeight}px`;
    surface.style.transform = `scale(${scale})`;
    stage.style.width = `${Math.ceil(previewWidth * scale)}px`;
    stage.style.height = `${Math.ceil(Math.max(previewHeight, surface.scrollHeight) * scale)}px`;
    stage.style.setProperty('--preview-scale', String(scale));
    const zoom = document.getElementById('designZoomValue');
    if (zoom) zoom.textContent = `${Math.round(scale * 100)}%`;
  };

  fit();
  window.requestAnimationFrame(fit);
  _previewResizeObserver?.disconnect();
  if (typeof ResizeObserver !== 'undefined') {
    _previewResizeObserver = new ResizeObserver(fit);
    _previewResizeObserver.observe(preview);
  }
}

function _disposeDesignPreview() {
  disposeDesignContent(document.querySelector('#pagePreview .runtime-design-host'));
  _previewResizeObserver?.disconnect();
  _previewResizeObserver = null;
}

function _designElementFromEvent(preview, event) {
  const shadow = preview.querySelector('.runtime-design-host')?.shadowRoot;
  const element = event.composedPath?.().find(node => node?.dataset?.previewPath !== undefined);
  if (element) return element;
  return shadow?.elementFromPoint(event.clientX, event.clientY)?.closest('[data-preview-path]') || null;
}

function _clearDesignDropTargets(preview) {
  preview?.querySelector('.design-drop-indicator')?.remove();
  preview?.classList.remove('design-drop-target');
  preview?.querySelector('.runtime-design-host')?.shadowRoot?.querySelectorAll('.design-drop-target')
    .forEach(element => element.classList.remove('design-drop-target'));
}

function _showDesignDropTarget(preview, target) {
  target.element?.classList.add('design-drop-target');
  const indicator = document.createElement('div');
  indicator.className = 'design-drop-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.dataset.label = `${_designDrag.type ? 'Insert' : 'Move'} ${target.empty ? 'into ' + target.name : 'here'}`;
  Object.assign(indicator.style, target.marker);
  preview.appendChild(indicator);
  return indicator;
}

function _attachPreviewActions(preview, pageIndex, shadow) {
  let disabledPointer = null;
  preview.onclick = event => {
    if (_designElementFromEvent(preview, event)) return;
    _selection = { kind: 'page' };
    _refreshLayoutEditor(pageIndex);
  };
  shadow.addEventListener('pointerdown', event => {
    const item = _designElementFromEvent(preview, event);
    disabledPointer = item?.matches(':disabled') ? { path: item.dataset.previewPath, x: event.clientX, y: event.clientY } : null;
  }, true);
  shadow.addEventListener('pointerup', event => {
    const item = _designElementFromEvent(preview, event);
    if (!disabledPointer || item?.dataset.previewPath !== disabledPointer.path
      || Math.hypot(event.clientX - disabledPointer.x, event.clientY - disabledPointer.y) >= 4) return;
    event.preventDefault();
    event.stopPropagation();
    _selectElement(disabledPointer.path.split('.').map(Number));
    disabledPointer = null;
  }, true);
  shadow.addEventListener('click', event => {
    const item = _designElementFromEvent(preview, event);
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    _selectElement(item.dataset.previewPath.split('.').map(Number));
  }, true);
  shadow.addEventListener('keydown', event => {
    const item = _designElementFromEvent(preview, event);
    if (!item || event.target !== item || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const path = item.dataset.previewPath;
    _selectElement(path.split('.').map(Number));
    preview.querySelector('.runtime-design-host')?.shadowRoot?.querySelector(`[data-preview-path="${path}"]`)?.focus({ preventScroll: true });
  }, true);
  for (const type of ['contextmenu', 'input', 'change', 'submit']) {
    shadow.addEventListener(type, event => { event.preventDefault(); event.stopPropagation(); }, true);
  }
  preview.ondragstart = event => {
    const item = _designElementFromEvent(preview, event);
    if (!item) return;
    _designDrag = { pageIndex, path: _pathFromDataset(item.dataset.previewPath) };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', item.dataset.previewPath);
    event.stopPropagation();
  };
  preview.ondragend = () => { _designDrag = null; _clearDesignDropTargets(preview); };
  preview.ondragover = event => {
    const target = _designDropTarget(preview, pageIndex, event);
    _clearDesignDropTargets(preview);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = _designDrag.type ? 'copy' : 'move';
    _showDesignDropTarget(preview, target);
  };
  preview.ondragleave = event => {
    if (!preview.contains(event.relatedTarget) && !shadow.contains(event.relatedTarget)) _clearDesignDropTargets(preview);
  };
  preview.ondrop = event => {
    const target = _designDropTarget(preview, pageIndex, event);
    _clearDesignDropTargets(preview);
    if (!target) return;
    event.preventDefault();
    if (_designDrag.type) _placeDesignElement(pageIndex, _designDrag.type, target.parentPath, target.index);
    else _moveElementToPosition(pageIndex, _designDrag.path, target.parentPath, target.index);
    _designDrag = null;
  };
}

function _designDropTarget(preview, pageIndex, event) {
  if (!_designDrag || (_designDrag.path && _designDrag.pageIndex !== pageIndex)) return null;
  const layout = _config.pages[pageIndex]?.layout;
  if (!layout) return null;
  const shadow = preview.querySelector('.runtime-design-host')?.shadowRoot;
  const content = shadow?.querySelector('.design-content');
  if (!content) return null;
  const element = _designElementFromEvent(preview, event);
  const path = element ? _pathFromDataset(element.dataset.previewPath) : null;
  const item = path ? _getNodeAt(layout, path) : null;
  let parentPath = [];
  let index;
  // Container edges insert beside it; its interior inserts among its children.
  for (let depth = 1; path && depth <= path.length; depth += 1) {
    const candidatePath = path.slice(0, depth);
    const candidate = _getNodeAt(layout, candidatePath);
    if (!_isContainer(candidate)) continue;
    const node = shadow.querySelector(`[data-preview-path="${candidatePath.join('.')}"]`);
    if (!node || !candidate.children?.length) continue;
    const owner = depth > 1 ? _getNodeAt(layout, candidatePath.slice(0, -1)) : null;
    const horizontal = ['row', 'matrix'].includes(owner?.type);
    const rect = node.getBoundingClientRect();
    const start = horizontal ? rect.left : rect.top;
    const end = horizontal ? rect.right : rect.bottom;
    const coordinate = horizontal ? event.clientX : event.clientY;
    const edge = Math.min(8, (end - start) * 0.2);
    if (coordinate < start + edge || coordinate > end - edge) {
      parentPath = candidatePath.slice(0, -1);
      index = candidatePath.at(-1) + (coordinate > end - edge ? 1 : 0);
      break;
    }
  }
  if (index === undefined && item) parentPath = _isContainer(item) ? path : path.slice(0, -1);
  const parent = parentPath.length ? _getNodeAt(layout, parentPath) : null;
  const container = parentPath.length ? shadow.querySelector(`[data-preview-path="${parentPath.join('.')}"]`) : content;
  if (!container) return null;
  const children = [...container.children].filter(child => child.hasAttribute('data-preview-path'));
  const horizontal = ['row', 'matrix'].includes(parent?.type);
  const matrix = parent?.type === 'matrix';
  const bounds = children.map(child => child.getBoundingClientRect());
  if (index === undefined) {
    // Find the closest child, including when the pointer is in a gap or blank space.
    let nearest = 0;
    let distance = Infinity;
    bounds.forEach((rect, childIndex) => {
      const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
      const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
      const candidate = dx * dx + dy * dy;
      if (candidate < distance) { distance = candidate; nearest = childIndex; }
    });
    const rect = bounds[nearest];
    const after = rect && (matrix && event.clientY < rect.top ? false
      : matrix && event.clientY > rect.bottom ? true
        : horizontal ? event.clientX >= rect.left + rect.width / 2 : event.clientY >= rect.top + rect.height / 2);
    index = rect ? nearest + (after ? 1 : 0) : 0;
  }
  const valid = _designDrag.type ? _canPlaceInParent({ type: _designDrag.type }, parent)
    : _canDropAt(pageIndex, _designDrag.path, parentPath, index);
  if (!valid) return null;
  const rect = container.getBoundingClientRect();
  const previous = bounds[index - 1];
  const next = bounds[index];
  let marker;
  if (horizontal && bounds.length) {
    const sameLine = previous && next && Math.abs(previous.top - next.top) < 2;
    const x = sameLine ? (previous.right + next.left) / 2 : next ? next.left : previous.right;
    const anchor = next || previous;
    marker = { left: `${x - 1}px`, top: `${anchor.top}px`, width: '2px', height: `${anchor.height}px` };
  } else {
    const y = previous && next ? (previous.bottom + next.top) / 2 : next ? next.top : previous ? previous.bottom : rect.top + 16;
    marker = { left: `${rect.left + 4}px`, top: `${y - 1}px`, width: `${Math.max(4, rect.width - 8)}px`, height: '2px' };
  }
  return { element: parent ? container : null, parentPath, index, marker, empty: !children.length, name: parent?.type || 'page' };
}

function _openPreviewOverlay(pageIndex) {
  const page = _config.pages?.[pageIndex];
  if (!page) return;
  _closePreviewOverlay?.();
  const overlay = document.createElement('div');
  overlay.id = 'studioPreviewOverlay';
  overlay.className = 'preview-overlay';
  overlay.innerHTML = `<div class="preview-overlay-window" role="dialog" aria-modal="true" aria-label="Page preview">
    <header><div><span class="workspace-kicker">Live preview</span><strong>${_esc(page.label || 'Page')}</strong></div><button type="button" class="close-modal" aria-label="Close preview">×</button></header>
    <div class="preview-overlay-canvas" style="--preview-width:${Number(_config.global?.width) || 600}px;--preview-height:${Number(_config.global?.height) || 600}px">
          <iframe title="Runtime preview" class="runtime-preview" sandbox="allow-scripts allow-same-origin" src="/studioPreview.html"></iframe>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  const frame = overlay.querySelector('.runtime-preview');
  const previewTheme = () => ({
    light: document.documentElement.classList.contains('light-mode'),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--mh-accent').trim(),
    accentHover: getComputedStyle(document.documentElement).getPropertyValue('--mh-accent-hover').trim(),
  });
  const themeObserver = new MutationObserver(() => frame.contentWindow.postMessage({
    type: 'macrohero.preview.theme', theme: previewTheme(),
  }, window.location.origin));
  const close = () => {
    themeObserver.disconnect();
    overlay.remove();
    _closePreviewOverlay = null;
  };
  _closePreviewOverlay = close;
  overlay.querySelector('.close-modal').onclick = close;
  overlay.onclick = event => { if (event.target === overlay) close(); };
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  frame.addEventListener('load', () => frame.contentWindow.postMessage({
    type: 'macrohero.preview', config: deepClone(_config), pageIndex,
    theme: previewTheme(),
  }, window.location.origin), { once: true });
  overlay.querySelector('.close-modal').focus();
}

function _renderBlock(item, path, pageIndex) {
  const type = item.type || 'unknown';
  const pathStr = path.join('.');
  const selected = pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout'
    && _selection.kind === 'element' && _samePath(_selection.path, path) ? 'selected' : '';
  const children = _getChildren(item);
  const label = _blockLabel(item);
  const canHaveChildren = _isContainer(item);
  const isCollapsed = canHaveChildren && _isBuilderCollapsed(pageIndex, path);
  const blockIssues = _latestProjectIssues.filter(issue => (
    issue.pageIndex === pageIndex && _samePath(issue.path, path)
  ));
  const tool = DESIGN_TOOLS.flatMap(group => group.items).find(entry => entry.type.toLowerCase() === type.toLowerCase());

  return `<article class="builder-block depth-${Math.min(path.length, 4)} ${selected} ${isCollapsed ? 'collapsed' : ''} ${blockIssues.length ? 'has-issues' : ''}" data-path="${pathStr}" data-action="selectElement" role="treeitem" aria-level="${path.length}" aria-selected="${Boolean(selected)}" ${canHaveChildren ? `aria-expanded="${!isCollapsed}"` : ''} tabindex="0">
    <div class="builder-block-head">
      <span class="builder-drag-handle" title="Drag to move" aria-label="Drag to move">${_icon(GripVertical, 14)}</span>
      ${canHaveChildren ? `<button type="button" class="builder-toggle" data-action="toggleCollapse" data-path="${pathStr}" title="${isCollapsed ? 'Expand' : 'Collapse'} ${_attr(label)}" aria-label="${isCollapsed ? 'Expand' : 'Collapse'} ${_attr(label)}">${_icon(isCollapsed ? ChevronRight : ChevronDown, 14)}</button>` : '<span class="builder-toggle-spacer"></span>'}
      <span class="explorer-object-icon" title="${_attr(type)}">${_icon(tool?.icon || Square, 14)}</span>
      <div class="builder-block-title"><strong title="${_attr(label)}">${_esc(label)}</strong></div>
      <span class="tree-issue-badge element-issue-badge" data-element-issue-page="${pageIndex}" data-element-issue-path="${pathStr}" title="${_attr(blockIssues.map(issue => issue.message).join('\n'))}" ${blockIssues.length ? '' : 'hidden'}>${blockIssues.length}</span>
    </div>
    ${canHaveChildren && !isCollapsed ? _renderChildrenZone(item, path, pageIndex, children || []) : ''}
  </article>`;
}

function _renderChildrenZone(item, path, pageIndex, children) {
  const pathStr = path.join('.');
  const isMatrix = (item.type || '').toLowerCase() === 'matrix';
  return `<div class="builder-children ${isMatrix ? 'matrix-children' : ''}">
    <div class="builder-child-list" role="group" data-drop-parent="${pathStr}">
      ${children.length ? _renderBlockList(children, path, pageIndex) : _renderDropZone(path, 0)}
    </div>
    <div class="builder-outdent-zone" data-drop-outside="${pathStr}" aria-hidden="true"><span>Move outside container</span></div>
  </div>`;
}

function _attachBuilderActions(container, pageIndex) {
  container.querySelectorAll('[data-action]').forEach(el => {
    addTrackedListener(el, 'click', e => {
      if (Date.now() < _suppressBuilderClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const actionEl = e.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (!action) return;
      e.stopPropagation();

      const path = actionEl.dataset.path ? actionEl.dataset.path.split('.').map(Number) : null;
      if (action === 'selectElement') {
        if ((pageIndex !== _selectedPageIndex || _activeWorkspace !== 'screen-layout') && !_selectPage(pageIndex)) return;
        _selectElement(path);
      }
      if (action === 'toggleCollapse') _toggleBuilderCollapse(pageIndex, path);
    });
  });
  container.querySelectorAll('.builder-block[role="treeitem"]').forEach(item => {
    item.addEventListener('keydown', event => {
      if (event.target !== item) return;
      const path = _pathFromDataset(item.dataset.path);
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        if ((pageIndex !== _selectedPageIndex || _activeWorkspace !== 'screen-layout') && !_selectPage(pageIndex)) return;
        _selectElement(path);
        document.querySelector(`[data-builder-page="${pageIndex}"] .builder-block[data-path="${path.join('.')}"]`)?.focus({ preventScroll: true });
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const nodes = [...container.querySelectorAll('.builder-block[role="treeitem"]')].filter(node => node.getClientRects().length);
        const next = nodes[nodes.indexOf(item) + (event.key === 'ArrowUp' ? -1 : 1)];
        if (next) { event.preventDefault(); event.stopPropagation(); next.focus(); }
      } else if (event.key === 'Delete' && pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout') {
        event.preventDefault();
        event.stopPropagation();
        _selection = { kind: 'element', path };
        _runDesignAction(pageIndex, 'delete');
      } else if (['ArrowLeft', 'ArrowRight'].includes(event.key) && _isContainer(_getNodeAt(_config.pages[pageIndex].layout, path))) {
        const collapsed = _isBuilderCollapsed(pageIndex, path);
        if ((event.key === 'ArrowRight' && collapsed) || (event.key === 'ArrowLeft' && !collapsed)) {
          event.preventDefault();
          event.stopPropagation();
          _toggleBuilderCollapse(pageIndex, path);
          container.querySelector(`.builder-block[data-path="${path.join('.')}"]`)?.focus({ preventScroll: true });
        }
      }
    });
  });
}

function _attachBuilderDragDrop(container, pageIndex) {
  _builderDragControllers.get(container)?.abort();
  const dragController = new AbortController();
  _builderDragControllers.set(container, dragController);
  const listenerOptions = { signal: dragController.signal };
  let pointerSession = null;

  const clearIndicators = () => {
    container.classList.remove('is-dragging');
    container.querySelectorAll('.dragging, .drop-active, .drop-disabled, .drop-inside').forEach(node => {
      node.classList.remove('dragging', 'drop-active', 'drop-disabled', 'drop-inside');
    });
    const preview = document.getElementById('pagePreview');
    _clearDesignDropTargets(preview);
    _dropTarget = null;
  };

  const refreshDropZones = () => {
    container.querySelectorAll('.builder-drop-zone').forEach(zone => {
      const spec = _dropSpecFromZone(zone);
      zone.classList.toggle('drop-disabled', !_canDropAt(pageIndex, _draggedElement.path, spec.parentPath, spec.index));
    });
    container.querySelectorAll('.builder-outdent-zone').forEach(zone => {
      const spec = _dropSpecFromOutdent(zone);
      zone.classList.toggle('drop-disabled', !_canDropAt(pageIndex, _draggedElement.path, spec.parentPath, spec.index));
    });
  };

  const startPointerDrag = session => {
    session.started = true;
    _draggedElement = { pageIndex, path: [...session.path] };
    _designDrag = { pageIndex, path: [...session.path] };
    session.block.classList.add('dragging');
    container.classList.add('is-dragging');
    document.documentElement.classList.add('builder-pointer-dragging');
    refreshDropZones();
  };

  const updatePointerTarget = event => {
    const hitTarget = document.elementFromPoint(event.clientX, event.clientY);
    const preview = document.getElementById('pagePreview');
    _clearDesignDropTargets(preview);
    if (preview && hitTarget && preview.contains(hitTarget)) {
      const target = _designDropTarget(preview, pageIndex, { target: hitTarget, clientX: event.clientX, clientY: event.clientY });
      _clearActiveDropIndicator(container);
      if (!target) { _dropTarget = null; return; }
      const indicator = _showDesignDropTarget(preview, target);
      _dropTarget = { ...target, indicator, surface: true };
      return;
    }
    const spec = _resolveDropSpec(event, container, pageIndex, hitTarget);
    if (!spec || !_canDropAt(pageIndex, _draggedElement.path, spec.parentPath, spec.index)) {
      if (_dropTarget && _pointNearIndicator(event, _dropTarget.indicator)) return;
      _clearActiveDropIndicator(container);
      return;
    }
    if (_sameDropTarget(_dropTarget, spec)) return;
    _clearActiveDropIndicator(container);
    spec.indicator?.classList.add(spec.inside ? 'drop-inside' : 'drop-active');
    _dropTarget = spec;
  };

  const finishPointerDrag = (event = null, commit = false) => {
    const session = pointerSession;
    if (!session) return;

    let spec = null;
    if (commit && session.started && event) {
      const hitTarget = document.elementFromPoint(event.clientX, event.clientY);
      const preview = document.getElementById('pagePreview');
      const resolvedSpec = preview && hitTarget && preview.contains(hitTarget)
        ? _designDropTarget(preview, pageIndex, { target: hitTarget, clientX: event.clientX, clientY: event.clientY })
        : _resolveDropSpec(event, container, pageIndex, hitTarget);
      const resolvedIsValid = resolvedSpec
        && _canDropAt(pageIndex, session.path, resolvedSpec.parentPath, resolvedSpec.index);
      spec = resolvedIsValid
        ? resolvedSpec
        : (hitTarget && container.contains(hitTarget) ? _dropTarget : null);
    }

    pointerSession = null;
    _draggedElement = null;
    _designDrag = null;
    document.documentElement.classList.remove('builder-pointer-dragging');
    if (session.started) _suppressBuilderClickUntil = Date.now() + 250;
    clearIndicators();

    try {
      if (session.handle.hasPointerCapture?.(session.pointerId)) {
        session.handle.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Pointer capture may already have been released by the browser.
    }

    if (spec && _canDropAt(pageIndex, session.path, spec.parentPath, spec.index)) {
      _moveElementToPosition(pageIndex, session.path, spec.parentPath, spec.index);
    }
  };

  container.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    const handle = event.target.closest('.builder-drag-handle');
    const block = handle?.closest('.builder-block');
    if (!handle || !block || !container.contains(block)) return;

    event.preventDefault();
    event.stopPropagation();
    pointerSession = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      path: _pathFromDataset(block.dataset.path),
      block,
      handle,
      started: false,
    };
    handle.setPointerCapture?.(event.pointerId);
  }, listenerOptions);

  container.addEventListener('pointermove', event => {
    if (!pointerSession || event.pointerId !== pointerSession.pointerId) return;
    event.preventDefault();
    if (!pointerSession.started) {
      const distance = Math.hypot(
        event.clientX - pointerSession.startX,
        event.clientY - pointerSession.startY,
      );
      if (distance < 4) return;
      startPointerDrag(pointerSession);
    }
    updatePointerTarget(event);
  }, listenerOptions);

  container.addEventListener('pointerup', event => {
    if (!pointerSession || event.pointerId !== pointerSession.pointerId) return;
    if (pointerSession.started) event.preventDefault();
    finishPointerDrag(event, true);
  }, listenerOptions);

  container.addEventListener('pointercancel', event => {
    if (!pointerSession || event.pointerId !== pointerSession.pointerId) return;
    finishPointerDrag();
  }, listenerOptions);

  container.addEventListener('lostpointercapture', event => {
    if (!pointerSession || event.pointerId !== pointerSession.pointerId) return;
    finishPointerDrag();
  }, listenerOptions);

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !pointerSession) return;
    event.preventDefault();
    finishPointerDrag();
  }, listenerOptions);

  window.addEventListener('blur', () => finishPointerDrag(), listenerOptions);
  dragController.signal.addEventListener('abort', () => finishPointerDrag(), { once: true });
}

function _resolveDropSpec(event, container, pageIndex, eventTarget = event.target) {
  if (!eventTarget?.closest) return null;
  const outdent = eventTarget.closest('.builder-outdent-zone');
  if (outdent && container.contains(outdent)) {
    return { ..._dropSpecFromOutdent(outdent), indicator: outdent, inside: false };
  }
  const zone = eventTarget.closest('.builder-drop-zone');
  if (zone && container.contains(zone)) return { ..._dropSpecFromZone(zone), indicator: zone, inside: false };

  const head = eventTarget.closest('.builder-block-head');
  const block = head?.closest('.builder-block') || eventTarget.closest('.builder-block');
  if (block && container.contains(block)) {
    const targetPath = _pathFromDataset(block.dataset.path);
    const item = _getNodeAt(_config.pages[pageIndex].layout, targetPath);
    if (_isContainer(item)) {
      return {
        parentPath: targetPath,
        index: (_getChildren(item) || []).length,
        indicator: block,
        inside: true,
      };
    }
    const rect = block.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    return {
      parentPath: targetPath.slice(0, -1),
      index: targetPath[targetPath.length - 1] + (after ? 1 : 0),
      indicator: _findDropZone(container, targetPath.slice(0, -1), targetPath[targetPath.length - 1] + (after ? 1 : 0)),
      inside: false,
    };
  }

  const childList = eventTarget.closest('.builder-child-list');
  if (childList && container.contains(childList)) {
    const parentPath = _pathFromDataset(childList.dataset.dropParent);
    const parent = _getNodeAt(_config.pages[pageIndex].layout, parentPath);
    return {
      parentPath,
      index: (_getChildren(parent) || []).length,
      indicator: childList,
      inside: true,
    };
  }

  if (container.contains(eventTarget)) {
    return {
      parentPath: [],
      index: _config.pages[pageIndex].layout.length,
      indicator: _findDropZone(container, [], _config.pages[pageIndex].layout.length) || container,
      inside: false,
    };
  }
  return null;
}

function _dropSpecFromOutdent(zone) {
  const containerPath = _pathFromDataset(zone.dataset.dropOutside);
  return {
    parentPath: containerPath.slice(0, -1),
    index: containerPath[containerPath.length - 1] + 1,
  };
}

function _dropSpecFromZone(zone) {
  return {
    parentPath: _pathFromDataset(zone.dataset.dropParent),
    index: Number(zone.dataset.dropIndex) || 0,
  };
}

function _sameDropTarget(previous, next) {
  return Boolean(previous && next)
    && previous.indicator === next.indicator
    && previous.index === next.index
    && previous.inside === next.inside
    && _samePath(previous.parentPath, next.parentPath);
}

function _clearActiveDropIndicator(container) {
  container.querySelectorAll('.drop-active, .drop-inside').forEach(node => {
    node.classList.remove('drop-active', 'drop-inside');
  });
  _dropTarget = null;
}

function _pointNearIndicator(event, indicator, margin = 7) {
  if (!indicator?.getBoundingClientRect) return false;
  const rect = indicator.getBoundingClientRect();
  return event.clientX >= rect.left - margin
    && event.clientX <= rect.right + margin
    && event.clientY >= rect.top - margin
    && event.clientY <= rect.bottom + margin;
}

function _findDropZone(container, parentPath, index) {
  const parent = parentPath.join('.');
  return [...container.querySelectorAll('.builder-drop-zone')].find(zone => (
    zone.dataset.dropParent === parent && Number(zone.dataset.dropIndex) === index
  )) || null;
}

function _pathFromDataset(value) {
  return String(value || '').split('.').filter(Boolean).map(Number);
}

function _canDropAt(pageIndex, sourcePath, parentPath, index) {
  const root = _config.pages[pageIndex]?.layout;
  return _canDropInLayout(root, sourcePath, parentPath, index);
}

function _canDropInLayout(root, sourcePath, parentPath, index) {
  const source = _getNodeAt(root, sourcePath);
  if (!root || !source || !Array.isArray(parentPath)) return false;
  if (_samePath(parentPath, sourcePath) || _isDescendantPath(parentPath, sourcePath)) return false;
  const parent = parentPath.length ? _getNodeAt(root, parentPath) : null;
  if (parentPath.length && !_isContainer(parent)) return false;
  if (!_canPlaceInParent(source, parent)) return false;

  return true;
}

export function moveLayoutElement(layout, sourcePath, parentPath, requestedIndex) {
  if (!_canDropInLayout(layout, sourcePath, parentPath, requestedIndex)) return null;
  const source = _getNodeAt(layout, sourcePath);
  const sourceLocation = _findNodeLocation(layout, source);
  const parent = parentPath.length ? _getNodeAt(layout, parentPath) : null;
  const destination = parent ? _ensureChildren(parent) : layout;
  if (!sourceLocation) return null;

  let insertIndex = Math.max(0, Math.min(Number(requestedIndex) || 0, destination.length));
  if (sourceLocation.array === destination && sourceLocation.index < insertIndex) insertIndex -= 1;
  if (sourceLocation.array === destination && sourceLocation.index === insertIndex) {
    return { item: source, path: [...sourcePath], moved: false };
  }
  sourceLocation.array.splice(sourceLocation.index, 1);
  destination.splice(insertIndex, 0, source);
  return { item: source, path: _findPathByReference(layout, source), moved: true };
}

function _moveElementToPosition(pageIndex, sourcePath, parentPath, requestedIndex) {
  const root = _config.pages[pageIndex].layout;
  if (!_canDropAt(pageIndex, sourcePath, parentPath, requestedIndex)) return;
  const collapsedItems = _collectContainerPaths(root)
    .filter(path => _isBuilderCollapsed(pageIndex, path))
    .map(path => _getNodeAt(root, path))
    .filter(Boolean);

  const result = moveLayoutElement(root, sourcePath, parentPath, requestedIndex);
  if (!result) return;
  if (!result.moved) return;

  const pageKeyPrefix = `${_config.pages[pageIndex]?.id || pageIndex}:`;
  [..._collapsedBuilderPaths].forEach(key => {
    if (key.startsWith(pageKeyPrefix)) _collapsedBuilderPaths.delete(key);
  });
  collapsedItems.forEach(item => {
    const path = _findPathByReference(root, item);
    if (path) _collapsedBuilderPaths.add(_builderCollapseKey(pageIndex, path));
  });

  _selection = { kind: 'element', path: result.path || [0] };
  _notify();
  _refreshLayoutEditor(pageIndex);
}

function _canPlaceInParent(item, parent) {
  const isMatrixButton = String(item?.type || '').toLowerCase() === 'matrixbutton';
  const isMatrixParent = String(parent?.type || '').toLowerCase() === 'matrix';
  return isMatrixButton === isMatrixParent;
}

function _findNodeLocation(items, target, parent = null) {
  for (let index = 0; index < (items || []).length; index += 1) {
    const item = items[index];
    if (item === target) return { array: items, index, parent };
    const nested = _findNodeLocation(_getChildren(item) || [], target, item);
    if (nested) return nested;
  }
  return null;
}

function _findPathByReference(items, target, basePath = []) {
  for (let index = 0; index < (items || []).length; index += 1) {
    const item = items[index];
    const path = [...basePath, index];
    if (item === target) return path;
    const nested = _findPathByReference(_getChildren(item) || [], target, path);
    if (nested) return nested;
  }
  return null;
}

function _setInspectorDirty(dirty) {
  _inspectorDirty = dirty;
  document.dispatchEvent(new CustomEvent('macrohero:inspector-draft', { detail: { dirty } }));
}

export function applyPendingInspectorChanges() {
  if (_selection.kind === 'element') {
    const invalid = [...document.querySelectorAll('#propertyPanel input[data-prop]')].find(input => !input.validity.valid);
    if (invalid) return setFieldError(invalid, invalid.validationMessage || 'Enter a valid value.');
  }
  if (!_inspectorDirty) return true;
  if (_selection.kind === 'variable') return Boolean(_saveVariableFromInspector());
  if (_selection.kind === 'hook') return Boolean(_saveHookFromInspector());
  _setInspectorDirty(false);
  return true;
}

function _renderPropertyPanel() {
  const panel = document.getElementById('propertyPanel');
  if (!panel) return;
  _updateNarrowViews();
  panel.oninput = () => {
    if (['variable', 'hook'].includes(_selection.kind)) _setInspectorDirty(true);
  };
  if (_selection.kind === 'hook') {
    panel.innerHTML = _renderHookInspector();
    _attachHookInspector();
    enhanceCodeEditors(panel, { variables: _scriptCompletionVariables() });
    enhanceForm(panel);
    return;
  }
  if (_selection.kind === 'variable') {
    panel.innerHTML = _renderVariableInspector();
    _attachVariableInspector();
    enhanceCodeEditors(panel, { variables: _scriptCompletionVariables() });
    enhanceForm(panel);
    return;
  }
  if (_selection.kind === 'element') {
    panel.innerHTML = _renderElementInspector();
    _attachElementInspector();
    enhanceCodeEditors(panel, { variables: _scriptCompletionVariables() });
    enhanceForm(panel);
    return;
  }
  panel.innerHTML = _renderPageInspector();
}

function _renderPageInspector() {
  const page = _config.pages?.[_selectedPageIndex];
  if (!page) return '<div class="property-empty">Select a page.</div>';
  return `<div class="property-header">
    <span class="section-title">Page</span>
  </div>
  <p class="property-help">Edit page label and id in the header. Select a variable or block to edit its properties.</p>
  <div class="property-summary">
    <div><strong>${Object.keys(page.state || {}).length}</strong><span>state</span></div>
    <div><strong>${Object.keys(page.computed || {}).length}</strong><span>computed</span></div>
    <div><strong>${(page.hooks || []).length}</strong><span>events</span></div>
    <div><strong>${(page.layout || []).length}</strong><span>root blocks</span></div>
  </div>`;
}

function _renderHookInspector() {
  const { pageIndex, hookIndex } = _selection;
  const page = _config.pages?.[pageIndex];
  if (!page) return '<div class="property-empty">Select a page.</div>';
  const isNew = hookIndex === null || hookIndex === undefined;
  const hook = isNew ? {
    id: _uniqueHookId(page, 'metadata_changed'),
    label: 'Metadata changed',
    enabled: true,
    watch: 'OwlTrackers.onChange(Page.token, "HP")',
    condition: '',
    commands: [],
  } : deepClone(page.hooks?.[hookIndex] || {});

  return `<div class="property-header">
      <span class="section-title">${isNew ? 'Add event' : `Edit ${_esc(hook.label || hook.id)}`}</span>
      <div class="property-header-actions">
        <button type="button" class="btn-small btn-quiet" id="cancelHookInspector">Cancel</button>
        <button type="button" class="btn-small" id="saveHookInspector">Save</button>
      </div>
    </div>
    <div class="input-group"><label>ID</label><input id="hookIdInput" type="text" value="${_attr(hook.id || '')}" /></div>
    <div class="input-group"><label>Label</label><input id="hookLabelInput" type="text" value="${_attr(hook.label || '')}" /></div>
    <div class="input-group"><label class="checkbox-label"><input id="hookEnabledInput" type="checkbox" ${hook.enabled === false ? '' : 'checked'} /> Enabled</label></div>
    <div class="input-group"><label>Watch</label><textarea id="hookWatchInput" data-editor-lang="javascript" rows="4">${_esc(hook.watch || '')}</textarea><small>Returns one observer descriptor, for example <code>OwlTrackers.onChange(Page.token, "HP")</code>, <code>Scene.onMetadataChange("key")</code>, or <code>Broadcast.onMessage("channel")</code>.</small></div>
    <div class="input-group"><label>Condition <small>optional</small></label><textarea id="hookConditionInput" data-editor-lang="javascript" rows="3">${_esc(hook.condition || '')}</textarea><small>Runs only when the expression is truthy. The read-only <code>Event</code> object is available.</small></div>
    <div class="input-group"><label>Commands</label><textarea id="hookCommandsInput" data-editor-lang="javascript" rows="9">${_esc(dedentCommandList(hook.commands || []).join('\n'))}</textarea></div>`;
}

function _attachHookInspector() {
  document.getElementById('cancelHookInspector').onclick = () => {
    _setInspectorDirty(false);
    _selection = { kind: 'page-hooks' };
    renderPageHooksPanel(_selectedPageIndex);
  };
  document.getElementById('saveHookInspector').onclick = () => _saveHookFromInspector();
}

function _saveHookFromInspector() {
  const { pageIndex, hookIndex } = _selection;
  const page = _config.pages?.[pageIndex];
  if (!page) return;
  if (!Array.isArray(page.hooks)) page.hooks = [];
  const id = document.getElementById('hookIdInput').value.trim();
  const watch = document.getElementById('hookWatchInput').value.trim();
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) {
    return setFieldError('hookIdInput', 'Event ID must be a valid JavaScript identifier.');
  }
  if (page.hooks.some((hook, index) => hook?.id === id && index !== hookIndex)) {
    return setFieldError('hookIdInput', `Event ID "${id}" already exists on this page.`);
  }
  if (!watch) {
    return setFieldError('hookWatchInput', 'Watch expression is required.');
  }
  const commands = document.getElementById('hookCommandsInput').value.split('\n').filter(line => line.trim());
  if (!commands.length) return setFieldError('hookCommandsInput', 'Add at least one command.');
  const hook = {
    id,
    label: document.getElementById('hookLabelInput').value.trim() || id,
    enabled: document.getElementById('hookEnabledInput').checked,
    watch,
    commands,
  };
  const condition = document.getElementById('hookConditionInput').value.trim();
  if (condition) hook.condition = condition;

  const nextIndex = hookIndex === null || hookIndex === undefined ? page.hooks.length : hookIndex;
  page.hooks[nextIndex] = hook;
  _selection = { kind: 'hook', pageIndex, hookIndex: nextIndex };
  _setInspectorDirty(false);
  _notify();
  renderSidebar();
  renderPageHooksPanel(pageIndex);
  return true;
}

function _uniqueHookId(page, base = 'event') {
  const used = new Set((page?.hooks || []).map(hook => hook?.id).filter(Boolean));
  let id = base;
  let suffix = 2;
  while (used.has(id)) id = `${base}_${suffix++}`;
  return id;
}

function _renderVariableInspector() {
  const { owner, varKind, name } = _selection;
  const scope = _getScope(owner);
  const isNew = !name;
  const entry = name ? deepClone(scope[varKind]?.[name]) : {};
  const title = isNew ? `Add ${varKind}` : `Edit ${name}`;
  const referencesHtml = isNew ? '' : _renderVariableReferences(owner, name);
  const accessHtml = isNew ? '' : _renderVariableAccess(owner, name);

  if (varKind === 'computed') {
    const expr = typeof entry === 'string' ? entry : entry?.eval || '';
    return `<div class="property-header">
        <span class="section-title">${_esc(title)}</span>
        <div class="property-header-actions">
          <button type="button" class="btn-small btn-quiet" id="cancelInspector">Cancel</button>
          <button type="button" class="btn-small" id="saveVariableInspector">Save</button>
        </div>
      </div>
      ${accessHtml}
      <div class="input-group"><label>Name</label><input id="varNameInput" type="text" value="${_attr(name || '')}" /></div>
      <div class="input-group"><label>Expression</label><textarea id="varExpressionInput" class="inspector-expression" data-editor-lang="javascript">${_esc(expr)}</textarea></div>
      <div class="row-2">
        <div class="input-group"><label>Min</label><input id="varMinInput" type="number" step="any" value="${_attr(entry?.min ?? '')}" /></div>
        <div class="input-group"><label>Max</label><input id="varMaxInput" type="number" step="any" value="${_attr(entry?.max ?? '')}" /></div>
      </div>
      ${referencesHtml}`;
  }

  const defaultValue = isNew ? null : getStateDefault(scope, name);
  return `<div class="property-header">
      <span class="section-title">${_esc(title)}</span>
      <div class="property-header-actions">
        <button type="button" class="btn-small btn-quiet" id="cancelInspector">Cancel</button>
        <button type="button" class="btn-small" id="saveVariableInspector">Save</button>
      </div>
    </div>
    ${accessHtml}
    <div class="input-group"><label>Name</label><input id="varNameInput" type="text" value="${_attr(name || '')}" /></div>
    <div class="input-group"><label>Default Value (JSON or text)</label><input id="varDefaultInput" type="text" value="${_attr(_formatValueForInput(defaultValue))}" /></div>
    <div class="row-2">
      <div class="input-group"><label>Min</label><input id="varMinInput" type="number" step="any" value="${_attr(entry?.min ?? '')}" /></div>
      <div class="input-group"><label>Max</label><input id="varMaxInput" type="number" step="any" value="${_attr(entry?.max ?? '')}" /></div>
    </div>
    ${referencesHtml}`;
}

function _attachVariableInspector() {
  document.getElementById('cancelInspector').onclick = () => {
    _setInspectorDirty(false);
    const wasGlobal = _selection.owner === 'global';
    if (wasGlobal) {
      _selection = { kind: 'variables' };
      _showGlobalVariablesWorkspace();
      return;
    }
    _selection = { kind: 'page-variables' };
    if (_selectedPageIndex !== null) renderPageVariablesPanel(_selectedPageIndex);
  };
  document.getElementById('saveVariableInspector').onclick = () => _saveVariableFromInspector();
  document.querySelectorAll('#propertyPanel [data-copy-variable-path]').forEach(button => {
    button.onclick = async () => {
      const path = button.dataset.copyVariablePath;
      try {
        await navigator.clipboard.writeText(path);
        button.textContent = 'Copied';
      } catch {
        button.textContent = path;
      }
    };
  });
  document.querySelectorAll('#propertyPanel [data-variable-reference]').forEach(button => {
    button.onclick = () => {
      if (!applyPendingInspectorChanges()) return;
      const pageIndex = Number(button.dataset.pageIndex);
      if (button.dataset.variableReference === 'component') {
        _selectPage(pageIndex);
        _focusElementPath(pageIndex, button.dataset.path.split('.').map(Number));
      } else if (button.dataset.variableReference === 'hook') {
        _selectHook(pageIndex, Number(button.dataset.hookIndex));
      } else {
        const owner = button.dataset.owner === 'global' ? 'global' : pageIndex;
        _selectVariable(owner, 'computed', button.dataset.name);
      }
    };
  });
}

function _renderVariableAccess(owner, name) {
  const paths = owner === 'global'
    ? [`Global.${name}`]
    : [`Page.${name}`, `Pages.${_config.pages[Number(owner)]?.id}.${name}`];
  return `<div class="variable-access-paths">
    <span>Script access</span>
    ${paths.map(path => `<button type="button" class="variable-access-path" data-copy-variable-path="${_attr(path)}" title="Copy reference"><code>${_esc(path)}</code></button>`).join('')}
  </div>`;
}

function _renderElementInspector() {
  const page = _config.pages[_selectedPageIndex];
  const element = _getNodeAt(page.layout, _selection.path);
  if (!element) return '<div class="property-empty">Element not found.</div>';
  const type = element.type || 'button';
  return `<div class="property-header">
    <span class="section-title">${_esc(type)}</span>
    <small>${_esc(_breadcrumb(_selection.path))}</small>
  </div>
  ${_elementFields(type, element)}
  ${_textareaInput('Tooltip', 'tooltip', element.tooltip, { rows: 3, lang: 'markdown' })}`;
}

function _attachElementInspector() {
  const page = _config.pages[_selectedPageIndex];
  const element = _getNodeAt(page.layout, _selection.path);
  if (!element) return;

  document.querySelectorAll('#propertyPanel [data-prop]').forEach(input => {
    addTrackedListener(input, input.tagName === 'SELECT' || input.type === 'checkbox' ? 'change' : 'input', () => {
      if (input.type === 'number' && !input.validity.valid) { _setInspectorDirty(true); return; }
      clearFieldError(input);
      if (_inspectorDirty) _setInspectorDirty(false);
      _writeElementProp(element, input);
      _syncAfterElementEdit();
    });
  });

  document.querySelectorAll('#propertyPanel [data-command-prop]').forEach(input => {
    addTrackedListener(input, 'input', () => {
      const prop = input.dataset.commandProp;
      element[prop] = input.value.split('\n').filter(line => line.trim());
      _syncAfterElementEdit(false);
    });
  });

  _attachInspectorColorInputs(element);
}

function _attachInspectorColorInputs(element) {
  const panel = document.getElementById('propertyPanel');
  panel?.querySelectorAll('[data-color-toggle]').forEach(toggle => {
    const prop = toggle.dataset.colorToggle;
    const picker = panel.querySelector(`[data-color-picker="${prop}"]`);
    const code = panel.querySelector(`[data-color-code="${prop}"]`);
    if (!picker || !code) return;

    const setEnabled = enabled => {
      picker.disabled = !enabled;
      code.disabled = !enabled;
      if (enabled) {
        const value = code.value.trim() || picker.value || '#c8adff';
        code.value = value;
        element[prop] = value;
      } else {
        delete element[prop];
      }
      _syncAfterElementEdit();
    };

    addTrackedListener(toggle, 'change', () => setEnabled(toggle.checked));
    addTrackedListener(picker, 'input', () => {
      code.value = picker.value.toUpperCase();
      code.classList.remove('invalid');
      element[prop] = picker.value;
      _syncAfterElementEdit();
    });
    addTrackedListener(code, 'input', () => {
      const value = code.value.trim();
      const pickerValue = _normalizeColorForPicker(value);
      const dynamic = splitDisplayText(value).some(part => part.expression !== undefined);
      code.classList.toggle('invalid', Boolean(value) && !dynamic && !CSS.supports('color', value));
      if (pickerValue) picker.value = pickerValue;
      if (value) element[prop] = value;
      else delete element[prop];
      _syncAfterElementEdit();
    });
  });
}

function _syncAfterElementEdit(rerenderBuilder = true) {
  _renderPreview(_selectedPageIndex);
  if (rerenderBuilder) _renderBuilder(_selectedPageIndex);
  _notify();
}

function _elementFields(type, e) {
  switch ((type || '').toLowerCase()) {
    case 'button':
      return `
        ${_textInput('Label', 'label', e.label)}${_selectInput('Appearance', 'variant', e.variant || 'default', [['default', 'Normal'], ['primary', 'Primary'], ['danger', 'Destructive']])}
        ${_colorInput('Color', 'color', e.color)}
        ${_commandInput('onclick', 'onclick', e.onclick)}
        ${_commandInput('onrightclick', 'onrightclick', e.onrightclick)}`;
    case 'value':
      return `${_bindingSelect('Read from', e.var, 'all')}${_textInput('Label', 'label', e.label)}`;
    case 'input':
      return `${_bindingSelect('Bind to', e.var, 'state')}${_textInput('Label', 'label', e.label)}${_textInput('Placeholder', 'placeholder', e.placeholder)}${_commandInput('onupdate', 'onupdate', e.onupdate)}`;
    case 'counter':
      return `${_bindingSelect('Bind to', e.var, 'state')}${_textInput('Label', 'label', e.label)}${_numberInput('Step', 'step', e.step)}${_colorInput('Color', 'color', e.color)}${_commandInput('onupdate', 'onupdate', e.onupdate)}`;
    case 'checkbox':
    case 'toggle':
      return `${_bindingSelect('Bind to', e.var, 'state')}${_textInput('Label', 'label', e.label)}${_colorInput('Color', 'color', e.color)}${_commandInput('onupdate', 'onupdate', e.onupdate)}`;
    case 'dropdown':
      return `${_bindingSelect('Bind to', e.var, 'state')}${_textInput('Label', 'label', e.label)}${_optionsInput(e.options)}${_commandInput('onupdate', 'onupdate', e.onupdate)}`;
    case 'title':
      return `${_textInput('Text', 'text', e.text)}${_colorInput('Color', 'color', e.color)}`;
    case 'text':
      return `${_textareaInput('Text', 'text', e.text, { rows: 8, lang: 'markdown' })}`;
    case 'divider':
      return `${_colorInput('Color', 'color', e.color)}${_textInput('Height', 'height', e.height)}${_textInput('Margin', 'margin', e.margin)}${_selectInput('Style', 'style', e.style, [['', 'Default'], ['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']])}`;
    case 'row':
      return `<div class="property-summary"><div><strong>${(e.children || []).length}</strong><span>items</span></div></div>`;
    case 'stack':
      return `${_numberInput('Width weight', 'flex', e.flex ?? '', 'min="0.1" step="0.1"')}${_checkboxInput('Border', 'border', e.border)}${_colorInput('Color', 'color', e.color)}`;
    case 'matrix':
      return `${_numberInput('Columns', 'columns', e.columns ?? 4, 'min="1" step="1"')}${_numberInput('Width weight', 'flex', e.flex ?? '', 'min="0.1" step="0.1"')}${_selectInput('Button shape', 'buttonShape', e.buttonShape || 'square', [['square', 'Square'], ['rectangle', 'Rectangle']])}${_checkboxInput('Border', 'border', e.border)}${_colorInput('Color', 'color', e.color)}`;
    case 'matrixbutton':
      return `${_textInput('Label', 'label', e.label)}${_selectInput('Appearance', 'variant', e.variant || 'default', [['default', 'Normal'], ['primary', 'Primary'], ['danger', 'Destructive']])}${_textInput('Icon', 'icon', e.icon)}${_colorInput('Color', 'color', e.color)}${_colorInput('Border color', 'borderColor', e.borderColor)}${_commandInput('onclick', 'onclick', e.onclick)}${_commandInput('onrightclick', 'onrightclick', e.onrightclick)}`;
    default:
      return `<p class="property-help">Unknown element type: ${_esc(type)}</p>`;
  }
}

function _textInput(label, prop, value = '') {
  return `<div class="input-group"><label>${_esc(label)}</label><input type="text" data-prop="${prop}" value="${_attr(value || '')}" /></div>`;
}

function _numberInput(label, prop, value = '', attributes = '') {
  return `<div class="input-group"><label>${_esc(label)}</label><input type="number" data-prop="${prop}" value="${_attr(value ?? '')}" ${attributes || 'step="any"'} /></div>`;
}

function _textareaInput(label, prop, value = '', options = {}) {
  const lang = options.lang ? ` data-editor-lang="${_attr(options.lang)}"` : '';
  return `<div class="input-group"><label>${_esc(label)}</label><textarea data-prop="${prop}" rows="${options.rows || 4}"${lang}>${_esc(value || '')}</textarea></div>`;
}

function _checkboxInput(label, prop, value) {
  return `<div class="input-group"><label class="checkbox-label"><input type="checkbox" data-prop="${prop}" ${value ? 'checked' : ''} /> ${_esc(label)}</label></div>`;
}

function _selectInput(label, prop, value, options) {
  return `<div class="input-group"><label>${_esc(label)}</label><select data-prop="${prop}">
    ${options.map(([v, l]) => `<option value="${_attr(v)}" ${String(value ?? '') === String(v) ? 'selected' : ''}>${_esc(l)}</option>`).join('')}
  </select></div>`;
}

function _colorInput(label, prop, value) {
  const enabled = !!value;
  const pickerValue = _normalizeColorForPicker(value) || '#c8adff';
  return `<div class="input-group inspector-color-field">
    <div class="inspector-color-head">
      <label for="inspector-${_attr(prop)}-code">${_esc(label)}</label>
      <label class="checkbox-label"><input type="checkbox" data-color-toggle="${_attr(prop)}" ${enabled ? 'checked' : ''} /> Custom</label>
    </div>
    <div class="inspector-color-row">
      <input type="color" data-color-picker="${_attr(prop)}" value="${_attr(pickerValue)}" aria-label="Pick ${_attr(label)}" ${enabled ? '' : 'disabled'} />
      <input type="text" id="inspector-${_attr(prop)}-code" data-color-code="${_attr(prop)}" value="${_attr(value || pickerValue)}" placeholder="#C8ADFF or \${Page.color}" aria-label="${_attr(label)} HTML code" ${enabled ? '' : 'disabled'} />
    </div>
    <small class="form-hint">CSS color or expression, e.g. \${Page.color}.</small>
  </div>`;
}

function _normalizeColorForPicker(value) {
  const raw = String(value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/i.test(raw)) return `#${raw.slice(1).split('').map(char => char + char).join('')}`;
  return '';
}

function _commandInput(label, prop, commands) {
  return `<div class="input-group"><label>${_esc(label)}</label><textarea data-command-prop="${prop}" data-editor-lang="javascript" rows="5">${_esc(dedentCommandList(commands || []).join('\n'))}</textarea></div>`;
}

function _optionsInput(options = []) {
  const text = (options || []).map(opt => typeof opt === 'string' ? opt : `${opt.label || ''} | ${opt.value || ''}`).join('\n');
  return `<div class="input-group"><label>Options</label><textarea id="dropdownOptionsInput" data-prop="options" rows="5">${_esc(text)}</textarea><small>One per line, or "Label | value".</small></div>`;
}

function _bindingSelect(label, value, mode) {
  const options = mode === 'state' ? _stateVariableNames() : _allVariableNames();
  const warning = mode === 'state' && value && !options.includes(value)
    ? `<small class="warn">"${_esc(value)}" is not a State variable. Inputs can only bind State.</small>`
    : '';
  let selectedUsed = false;
  const optionGroups = _bindingOptionGroups(mode).map(group => {
    if (group.names.length === 0) return '';
    return `<optgroup label="${_attr(group.label)}">
      ${group.names.map(name => {
        const selected = !selectedUsed && name === value;
        if (selected) selectedUsed = true;
        return `<option value="${_attr(name)}" ${selected ? 'selected' : ''}>${_esc(name)}</option>`;
      }).join('')}
    </optgroup>`;
  }).join('');

  return `<div class="input-group"><label>${_esc(label)}</label><select data-prop="var">
    <option value="">Select variable...</option>
    ${optionGroups}
    ${value && !options.includes(value) ? `<option value="${_attr(value)}" selected>${_esc(value)} (missing)</option>` : ''}
  </select>${warning}</div>`;
}

function _writeElementProp(element, input) {
  const prop = input.dataset.prop;
  if (!prop) return;
  let value;
  if (input.type === 'checkbox') value = input.checked;
  else if (input.type === 'number') value = input.value === '' ? undefined : Number(input.value);
  else value = input.value;

  if (prop === 'options') {
    value = input.value.split('\n').filter(Boolean).map(line => line.includes(' | ')
      ? { label: line.split(' | ')[0].trim(), value: line.split(' | ')[1].trim() }
      : line.trim());
  }

  if (value === '' || value === undefined || value === false) delete element[prop];
  else element[prop] = value;
}

function _selectElement(path) {
  if (!applyPendingInspectorChanges()) return;
  _selection = { kind: 'element', path };
  _renderPreview(_selectedPageIndex);
  _renderBuilder(_selectedPageIndex);
  _renderPropertyPanel();
  _setNarrowView('properties');
}

function _focusElementPath(pageIndex, path) {
  for (const [key, buttonId] of [['application', 'toggleApplication'], ['pages', 'togglePages']]) {
    if (_collapsedExplorerBranches.has(key)) document.getElementById(buttonId)?.click();
  }
  const page = _config.pages?.[pageIndex];
  if (page?.id) {
    _collapsedExplorerBranches.delete(`page:${page.id}`);
    _expandedObjectPages.add(page.id);
  }
  for (let index = 1; index < path.length; index += 1) {
    _collapsedBuilderPaths.delete(_builderCollapseKey(pageIndex, path.slice(0, index)));
  }
  _selection = { kind: 'element', path };
  renderSidebar();
  _renderPreview(pageIndex);
  _renderBuilder(pageIndex);
  _renderPropertyPanel();
  _setNarrowView(window.matchMedia('(max-width: 640px)').matches ? 'explorer' : 'workspace');

  window.requestAnimationFrame(() => {
    const pathStr = path.join('.');
    const block = document.querySelector(`#pageBuilder .builder-block[data-path="${pathStr}"]`);
    if (!block) return;
    block.scrollIntoView({ block: 'center', behavior: 'smooth' });
    block.focus({ preventScroll: true });
  });
}

function _selectVariable(owner, varKind, name) {
  const sameWorkspace = owner === 'global' ? _activeWorkspace === 'variables'
    : _activeWorkspace === 'screen-variables' && _selectedPageIndex === Number(owner);
  const workspace = document.querySelector('.variables-workspace-content');
  const editor = document.querySelector('.editor-main');
  const workspaceScroll = sameWorkspace ? workspace?.scrollTop : null;
  const editorScroll = sameWorkspace ? editor?.scrollTop : null;
  if (!applyPendingInspectorChanges()) return;
  _selection = { kind: 'variable', owner, varKind, name };
  if (owner === 'global') {
    _showGlobalVariablesWorkspace();
  } else {
    _selectedPageIndex = Number(owner);
    _activeWorkspace = 'screen-variables';
    renderSidebar();
    renderPageVariablesPanel(_selectedPageIndex);
  }
  _setNarrowView('properties');
  if (workspaceScroll != null) {
    const nextWorkspace = document.querySelector('.variables-workspace-content');
    if (nextWorkspace) nextWorkspace.scrollTop = workspaceScroll;
  }
  if (editorScroll != null && editor) editor.scrollTop = editorScroll;
}

function _selectHook(pageIndex, hookIndex) {
  if (!applyPendingInspectorChanges()) return;
  _selectedPageIndex = pageIndex;
  _activeWorkspace = 'page-hooks';
  _selection = { kind: 'hook', pageIndex, hookIndex };
  renderSidebar();
  renderPageHooksPanel(pageIndex);
  _setNarrowView('properties');
}

function _deleteHook(pageIndex, hookIndex) {
  const page = _config.pages?.[pageIndex];
  const hook = page?.hooks?.[hookIndex];
  if (!hook || !confirm(`Delete event "${hook.label || hook.id || hookIndex + 1}"?`)) return;
  page.hooks.splice(hookIndex, 1);
  _selection = { kind: 'page-hooks' };
  _notify();
  renderSidebar();
  renderPageHooksPanel(pageIndex);
}

function _saveVariableFromInspector() {
  const { owner, varKind, name } = _selection;
  const scope = _getScope(owner);
  clearFormErrors(document.getElementById('propertyPanel'));
  const nextName = document.getElementById('varNameInput').value.trim();
  if (!nextName) {
    return setFieldError('varNameInput', 'Variable name is required.');
  }
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(nextName)) {
    return setFieldError('varNameInput', 'Use letters, digits, _ or $, and start with a letter, _ or $.');
  }
  if (nextName !== name && (Object.prototype.hasOwnProperty.call(scope.state || {}, nextName) || Object.prototype.hasOwnProperty.call(scope.computed || {}, nextName))) {
    return setFieldError('varNameInput', `Variable "${nextName}" already exists.`);
  }

  const limits = {};
  for (const [key, id] of [['min', 'varMinInput'], ['max', 'varMaxInput']]) {
    const input = document.getElementById(id);
    if (input.validity.badInput || input.validity.typeMismatch) return setFieldError(input, 'Enter a valid number.');
    if (input.value !== '') limits[key] = Number(input.value);
  }
  if (limits.min !== undefined && limits.max !== undefined && limits.min > limits.max) {
    return setFieldError('varMaxInput', 'Maximum must be greater than or equal to minimum.');
  }
  const expression = document.getElementById('varExpressionInput')?.value.trim();
  if (varKind === 'computed' && !expression) return setFieldError('varExpressionInput', 'Expression is required.');

  if (name && name !== nextName) {
    _renameVariableReferences(owner, name, nextName);
    delete scope[varKind][name];
  }
  if (!scope[varKind]) scope[varKind] = {};

  if (varKind === 'computed') {
    const expr = expression;
    const entry = { eval: expr };
    _assignOptionalNumber(entry, 'min', 'varMinInput');
    _assignOptionalNumber(entry, 'max', 'varMaxInput');
    scope.computed[nextName] = Object.keys(entry).length === 1 ? expr : entry;
  } else {
    const entry = { default: _parseLooseValue(document.getElementById('varDefaultInput').value) };
    _assignOptionalNumber(entry, 'min', 'varMinInput');
    _assignOptionalNumber(entry, 'max', 'varMaxInput');
    scope.state[nextName] = entry;
  }

  _selection = { kind: 'variable', owner, varKind, name: nextName };
  _setInspectorDirty(false);
  _notify();
  renderSidebar();
  if (owner === 'global') _showGlobalVariablesWorkspace();
  else if (_selectedPageIndex !== null) renderPageVariablesPanel(_selectedPageIndex);
  return true;
}

function _deleteVariable(owner, kind, name) {
  if (!name) return;
  const usages = _variableUsages(owner, name);
  const warning = usages.length
    ? `Delete ${kind} variable "${name}"? It still has ${usages.length} reference${usages.length === 1 ? '' : 's'}:\n${usages.slice(0, 8).map(usage => `- ${usage.label} (${usage.detail})`).join('\n')}${usages.length > 8 ? '\n- ...' : ''}`
    : `Delete ${kind} variable "${name}"?`;
  if (!confirm(warning)) return;
  const scope = _getScope(owner);
  delete scope[kind][name];
  _selection = owner === 'global' ? { kind: 'variables' } : { kind: 'page-variables' };
  _notify();
  renderSidebar();
  if (owner === 'global') _showGlobalVariablesWorkspace();
  else if (_selectedPageIndex !== null) renderPageVariablesPanel(_selectedPageIndex);
}

function _refreshLayoutEditor(pageIndex) {
  _renderPreview(pageIndex);
  _renderBuilder(pageIndex);
  _renderPropertyPanel();
}

function _defaultElement(type, parent = null) {
  if ((parent?.type || '').toLowerCase() === 'matrix') type = 'matrixButton';
  const defaults = {
    button: { type: 'button', label: 'Button', onclick: [] },
    value: { type: 'value', var: '', label: '' },
    input: { type: 'input', var: '', label: '' },
    counter: { type: 'counter', var: '', label: '', step: 1 },
    checkbox: { type: 'checkbox', var: '', label: '' },
    toggle: { type: 'toggle', var: '', label: '' },
    dropdown: { type: 'dropdown', var: '', label: '', options: [] },
    title: { type: 'title', text: 'Title' },
    text: { type: 'text', text: '' },
    divider: { type: 'divider' },
    row: { type: 'row', children: [] },
    stack: { type: 'stack', children: [] },
    matrix: { type: 'matrix', columns: 4, children: [] },
    matrixButton: { type: 'matrixButton', label: '', onclick: [] },
  };
  return deepClone(defaults[type] || defaults.button);
}

function _duplicateElement(pageIndex, path) {
  const arr = _getChildArray(_config.pages[pageIndex].layout, path);
  if (!arr) return;
  const idx = path[path.length - 1];
  arr.splice(idx + 1, 0, deepClone(arr[idx]));
  _selection = { kind: 'element', path: [...path.slice(0, -1), idx + 1] };
  _notify();
  _refreshLayoutEditor(pageIndex);
}

function _deleteElement(pageIndex, path) {
  const arr = _getChildArray(_config.pages[pageIndex].layout, path);
  if (!arr) return;
  arr.splice(path[path.length - 1], 1);
  _selection = { kind: 'page' };
  _notify();
  _refreshLayoutEditor(pageIndex);
}

function _moveElement(pageIndex, path, dir) {
  const arr = _getChildArray(_config.pages[pageIndex].layout, path);
  if (!arr) return;
  const idx = path[path.length - 1];
  const next = idx + dir;
  if (next < 0 || next >= arr.length) return;
  const [item] = arr.splice(idx, 1);
  arr.splice(next, 0, item);
  _selection = { kind: 'element', path: [...path.slice(0, -1), next] };
  _notify();
  _refreshLayoutEditor(pageIndex);
}

function _addPage() {
  if (!_config.pages) _config.pages = [];
  const page = {
    id: _uniquePageId(`page_${_config.pages.length + 1}`),
    label: 'New Page',
    state: {},
    computed: {},
    hooks: [],
    layout: [],
  };
  _config.pages.push(page);
  _selectPage(_config.pages.length - 1);
  _notify();
}

function _deletePage(index) {
  if (!confirm(`Delete page "${_config.pages[index].label || index}"?`)) return;
  _config.pages.splice(index, 1);
  if (_selectedPageIndex >= _config.pages.length) _selectedPageIndex = _config.pages.length - 1;
  renderSidebar();
  if (_selectedPageIndex >= 0 && _config.pages.length > 0) {
    if (_activeWorkspace === 'screen-variables') renderPageVariablesPanel(_selectedPageIndex);
    else if (_activeWorkspace === 'page-hooks') renderPageHooksPanel(_selectedPageIndex);
    else renderPagePanel(_selectedPageIndex);
  }
  else {
    _selectedPageIndex = null;
    _selection = { kind: 'page' };
    const c = document.getElementById('pageEditorContainer');
    if (c) c.innerHTML = _emptyState('No pages - click "+" to create one');
  }
  _notify();
}

function _movePage(index, dir) {
  const next = index + dir;
  if (next < 0 || next >= _config.pages.length) return;
  const [page] = _config.pages.splice(index, 1);
  _config.pages.splice(next, 0, page);
  if (_selectedPageIndex === index) _selectedPageIndex = next;
  renderSidebar();
  if (_activeWorkspace === 'screen-variables') renderPageVariablesPanel(_selectedPageIndex);
  else if (_activeWorkspace === 'page-hooks') renderPageHooksPanel(_selectedPageIndex);
  else renderPagePanel(_selectedPageIndex);
  _notify();
}

function _getScope(owner) {
  return owner === 'global' ? _config.global : _config.pages[Number(owner)];
}

function _stateVariableNames() {
  const page = _config.pages?.[_selectedPageIndex] || {};
  return [...Object.keys(_config.global?.state || {}), ...Object.keys(page.state || {})];
}

function _allVariableNames() {
  const page = _config.pages?.[_selectedPageIndex] || {};
  return [
    ...Object.keys(_config.global?.state || {}),
    ...Object.keys(_config.global?.computed || {}),
    ...Object.keys(page.state || {}),
    ...Object.keys(page.computed || {}),
  ];
}

function _scriptCompletionVariables() {
  const groups = _bindingOptionGroups('all').filter(group => (
    _selection.kind !== 'variable' || _selection.owner !== 'global' || group.shortLabel.startsWith('global')
  ));
  const localVariables = groups.flatMap(group => group.names.map(name => ({
    name,
    scope: group.shortLabel.startsWith('global') ? 'Global' : 'Page',
    detail: `${group.label}${group.shortLabel.includes('computed') ? ' · read-only' : ' · writable'}`,
    info: `${group.label} variable available as ${group.shortLabel.startsWith('global') ? 'Global' : 'Page'}.${name}.`,
  })));
  const pageVariables = (_config.pages || []).flatMap((page, pageIndex) => [
    ...Object.keys(page.state || {}).map(name => ({
      name,
      scope: 'Pages',
      pageKey: page.id,
      pageLabel: page.label || `Page ${pageIndex + 1}`,
      detail: `${page.label || page.id} State · writable`,
      info: `State variable available from every page as Pages.${page.id}.${name}.`,
    })),
    ...Object.keys(page.computed || {}).map(name => ({
      name,
      scope: 'Pages',
      pageKey: page.id,
      pageLabel: page.label || `Page ${pageIndex + 1}`,
      detail: `${page.label || page.id} Computed · read-only`,
      info: `Computed variable available from every page as Pages.${page.id}.${name}.`,
    })),
  ]);
  return [...localVariables, ...pageVariables];
}

function _bindingOptionGroups(mode) {
  const page = _config.pages?.[_selectedPageIndex] || {};
  const groups = [
    { label: 'Global State', shortLabel: 'global state', names: Object.keys(_config.global?.state || {}) },
    { label: 'Page State', shortLabel: 'page state', names: Object.keys(page.state || {}) },
  ];
  if (mode !== 'state') {
    groups.push(
      { label: 'Global Computed', shortLabel: 'global computed', names: Object.keys(_config.global?.computed || {}) },
      { label: 'Page Computed', shortLabel: 'page computed', names: Object.keys(page.computed || {}) },
    );
  }
  return groups;
}

function _getNodeAt(layout, path) {
  let node = { children: layout };
  for (const idx of path || []) {
    const children = _getChildren(node) || node.children;
    node = children?.[idx];
    if (!node) return null;
  }
  return node;
}

function _getChildArray(layout, path) {
  if (!path || path.length === 1) return layout;
  const parent = _getNodeAt(layout, path.slice(0, -1));
  return parent ? _getChildren(parent) : null;
}

function _getChildren(item) {
  if (!item) return null;
  return item.children || null;
}

function _ensureChildren(item) {
  if (!item.children) item.children = [];
  return item.children;
}

function _isContainer(item) {
  return CONTAINER_TYPES.has((item?.type || '').toLowerCase());
}

function _blockLabel(item) {
  const type = (item.type || '').toLowerCase();
  if (type === 'matrix') return `Matrix (${item.columns || 4} columns)`;
  if (type === 'row') return 'Row';
  if (type === 'stack') return 'Stack';
  return item.label || item.text || item.var || item.icon || type || 'Element';
}

function _breadcrumb(path) {
  return `Page > ${path.map(i => `Block ${i + 1}`).join(' > ')}`;
}

function _assignOptionalNumber(target, prop, inputId) {
  const raw = document.getElementById(inputId)?.value;
  if (raw === '') return;
  const value = Number(raw);
  if (Number.isFinite(value)) target[prop] = value;
}

function _parseLooseValue(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return '';
  try { return JSON.parse(text); } catch { return raw; }
}

function _formatValueForInput(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function _stateDesc(entry) {
  const value = entry && typeof entry === 'object' && 'default' in entry ? entry.default : entry;
  const parts = [`default: ${_formatValueForInput(value)}`];
  if (entry?.min !== undefined) parts.push(`min: ${entry.min}`);
  if (entry?.max !== undefined) parts.push(`max: ${entry.max}`);
  return parts.join(', ');
}

function _computedDesc(entry) {
  const expr = typeof entry === 'string' ? entry : entry?.eval || '';
  return expr || 'empty expression';
}

function _variableUsages(owner, name) {
  if (!name) return [];
  const usages = [];
  const ownerIndex = owner === 'global' ? null : Number(owner);
  const ownerPageId = ownerIndex === null ? null : _config.pages?.[ownerIndex]?.id;
  const pages = (_config.pages || []).map((page, pageIndex) => ({ page, pageIndex }));
  const referenced = (source, pageIndex, display = false) => {
    if (!source) return false;
    const pageKey = _config.pages?.[pageIndex]?.id || '';
    const dependencies = display ? displayDependencies(source, pageKey) : scriptDependencies(source, pageKey);
    if (!dependencies) {
      return owner === 'global' ? _containsPath(source, `Global.${name}`)
        : (pageIndex === ownerIndex && _containsPath(source, `Page.${name}`)) || _containsPath(source, `Pages.${ownerPageId}.${name}`);
    }
    const prefix = owner === 'global' ? 'Global' : ownerPageId;
    if (dependencies.has(`${prefix}.${name}`) || dependencies.has(`${prefix}.*`)
      || (owner !== 'global' && dependencies.has('Pages.*'))) return true;
    const page = _config.pages?.[pageIndex];
    const local = Object.hasOwn(page?.state || {}, name) || Object.hasOwn(page?.computed || {}, name);
    if (owner === 'global' ? local : pageIndex !== ownerIndex) return false;
    const scripts = display ? splitDisplayText(source).map(part => part.expression).filter(Boolean) : [source];
    return scripts.some(script => scriptReferencesIdentifier(script, name));
  };

  pages.forEach(({ page, pageIndex }) => {
    if (!page) return;
    _walkLayout(page.layout, (item, path) => {
      const fields = [];
      const local = Object.hasOwn(page.state || {}, name) || Object.hasOwn(page.computed || {}, name);
      if ((owner === 'global' ? !local : pageIndex === ownerIndex) && item.var === name) fields.push('binding');
      if ((owner === 'global' ? !local : pageIndex === ownerIndex) && item.optionsVar === name) fields.push('options');
      ['onclick', 'onrightclick', 'onupdate'].forEach(prop => {
        const source = Array.isArray(item[prop]) ? item[prop].join('\n') : String(item[prop] || '');
        if (referenced(source, pageIndex)) fields.push(prop);
      });
      ['label', 'text', 'content', 'tooltip', 'placeholder', 'color', 'borderColor'].forEach(prop => {
        if (referenced(item[prop], pageIndex, true)) fields.push(prop);
      });
      if (fields.length) {
        usages.push({ kind: 'component', pageIndex, path, label: _blockLabel(item), detail: fields.join(', ') });
      }
    });
    Object.entries(page.computed || {}).forEach(([computedName, entry]) => {
      if (pageIndex === ownerIndex && computedName === name) return;
      const expression = typeof entry === 'string' ? entry : entry?.eval || '';
      if (referenced(expression, pageIndex)) {
        usages.push({ kind: 'expression', pageIndex, label: computedName, detail: 'computed expression' });
      }
    });
    (page.hooks || []).forEach((hook, hookIndex) => {
      const sources = [hook?.watch, hook?.condition, ...(Array.isArray(hook?.commands) ? hook.commands : [])];
      if (sources.some(source => referenced(source, pageIndex))) {
        usages.push({
          kind: 'hook',
          pageIndex,
          hookIndex,
          label: hook?.label || hook?.id || `Event ${hookIndex + 1}`,
          detail: 'page event',
        });
      }
    });
  });

  if (owner === 'global') {
    Object.entries(_config.global?.computed || {}).forEach(([computedName, entry]) => {
      if (computedName === name) return;
      const expression = typeof entry === 'string' ? entry : entry?.eval || '';
      if (referenced(expression, null)) usages.push({ kind: 'expression', owner: 'global', label: computedName, detail: 'global computed expression' });
    });
  } else if (ownerPageId) {
    Object.entries(_config.global?.computed || {}).forEach(([computedName, entry]) => {
      const expression = typeof entry === 'string' ? entry : entry?.eval || '';
      if (referenced(expression, null)) usages.push({ kind: 'expression', owner: 'global', label: computedName, detail: 'global computed expression' });
    });
  }
  return usages;
}

function _renderVariableReferences(owner, name) {
  const usages = _variableUsages(owner, name);
  return `<section class="variable-references">
    <div class="variable-references-head"><strong>References</strong><span>${usages.length}</span></div>
    ${usages.length ? usages.map(usage => `<button type="button" class="variable-reference" data-variable-reference="${usage.kind}"
        data-page-index="${usage.pageIndex ?? ''}" data-owner="${usage.owner || ''}" data-name="${_attr(usage.label)}"
        data-path="${usage.path?.join('.') || ''}" data-hook-index="${usage.hookIndex ?? ''}">
        <span>${_esc(usage.label)}</span><small>${_esc((usage.pageIndex != null ? (_config.pages?.[usage.pageIndex]?.label || 'Page') + ' · ' : '') + usage.detail)}</small>
      </button>`).join('')
      : '<div class="tree-empty">No references found.</div>'}
  </section>`;
}

function _containsPath(source, path) {
  if (!source || !path) return false;
  return new RegExp(`(^|[^A-Za-z0-9_$])${_escapeRegExp(path)}(?=$|[^A-Za-z0-9_$])`).test(String(source));
}

function _renameVariableReferences(owner, previousName, nextName) {
  if (!previousName || previousName === nextName) return;
  const ownerIndex = owner === 'global' ? null : Number(owner);
  const ownerPageId = ownerIndex === null ? null : _config.pages?.[ownerIndex]?.id;
  const replacePath = (value, previousPath, nextPath) => String(value).replace(
    new RegExp(`\\b${_escapeRegExp(previousPath)}(?=$|[^A-Za-z0-9_$])`, 'g'),
    nextPath,
  );
  const replaceForPage = (value, pageIndex) => {
    let result = String(value);
    if (owner === 'global') return replacePath(result, `Global.${previousName}`, `Global.${nextName}`);
    if (pageIndex === ownerIndex) result = replacePath(result, `Page.${previousName}`, `Page.${nextName}`);
    return replacePath(result, `Pages.${ownerPageId}.${previousName}`, `Pages.${ownerPageId}.${nextName}`);
  };
  (_config.pages || []).forEach((page, pageIndex) => {
    _walkLayout(page.layout, item => {
      if ((owner === 'global' || pageIndex === ownerIndex) && item.var === previousName) item.var = nextName;
      ['onclick', 'onrightclick', 'onupdate'].forEach(prop => {
        if (Array.isArray(item[prop])) item[prop] = item[prop].map(value => replaceForPage(value, pageIndex));
        else if (typeof item[prop] === 'string') item[prop] = replaceForPage(item[prop], pageIndex);
      });
      ['label', 'text', 'content', 'tooltip', 'placeholder', 'color', 'borderColor'].forEach(prop => {
        if (typeof item[prop] === 'string') item[prop] = replaceForPage(item[prop], pageIndex);
      });
    });
    Object.entries(page.computed || {}).forEach(([key, entry]) => {
      if (typeof entry === 'string') page.computed[key] = replaceForPage(entry, pageIndex);
      else if (entry && typeof entry === 'object' && typeof entry.eval === 'string') entry.eval = replaceForPage(entry.eval, pageIndex);
    });
    (page.hooks || []).forEach(hook => {
      if (!hook || typeof hook !== 'object') return;
      if (typeof hook.watch === 'string') hook.watch = replaceForPage(hook.watch, pageIndex);
      if (typeof hook.condition === 'string') hook.condition = replaceForPage(hook.condition, pageIndex);
      if (Array.isArray(hook.commands)) hook.commands = hook.commands.map(command => replaceForPage(command, pageIndex));
    });
  });
  Object.entries(_config.global?.computed || {}).forEach(([key, entry]) => {
    const replaceGlobal = value => owner === 'global'
      ? replacePath(value, `Global.${previousName}`, `Global.${nextName}`)
      : replacePath(value, `Pages.${ownerPageId}.${previousName}`, `Pages.${ownerPageId}.${nextName}`);
    if (typeof entry === 'string') _config.global.computed[key] = replaceGlobal(entry);
    else if (entry && typeof entry === 'object' && typeof entry.eval === 'string') entry.eval = replaceGlobal(entry.eval);
  });
}

function _escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function _uniquePageId(base, currentPage = null) {
  const used = new Set((_config.pages || []).filter(page => page !== currentPage).map(page => page.id));
  const root = normalizePageId(base);
  let id = root;
  let suffix = 2;
  while (used.has(id)) {
    id = `${root}_${suffix}`;
    suffix += 1;
  }
  return id;
}

function _renamePageIdReferences(previousId, nextId) {
  if (!previousId || previousId === nextId) return;
  const escaped = previousId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\bPages\\.${escaped}(?=\\.)`, 'g');
  const rewrite = value => {
    if (typeof value === 'string') return value.replace(pattern, `Pages.${nextId}`);
    if (Array.isArray(value)) {
      value.forEach((entry, index) => { value[index] = rewrite(entry); });
      return value;
    }
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(key => { value[key] = rewrite(value[key]); });
    }
    return value;
  };
  rewrite(_config.global?.computed);
  (_config.pages || []).forEach(page => {
    rewrite(page.computed);
    rewrite(page.hooks);
    rewrite(page.layout);
  });
}

function _samePath(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
}

function _isDescendantPath(path, parentPath) {
  return Array.isArray(path)
    && Array.isArray(parentPath)
    && path.length > parentPath.length
    && parentPath.every((v, i) => path[i] === v);
}

function _builderCollapseKey(pageIndex, path) {
  const page = _config.pages?.[pageIndex];
  return `${page?.id || pageIndex}:${path.join('.')}`;
}

function _isBuilderCollapsed(pageIndex, path) {
  return _collapsedBuilderPaths.has(_builderCollapseKey(pageIndex, path));
}

function _collectContainerPaths(items, basePath = []) {
  const paths = [];
  (items || []).forEach((item, index) => {
    const path = [...basePath, index];
    if (!_isContainer(item)) return;
    paths.push(path);
    paths.push(..._collectContainerPaths(_getChildren(item) || [], path));
  });
  return paths;
}

function _walkLayout(items, visitor, basePath = []) {
  (items || []).forEach((item, index) => {
    const path = [...basePath, index];
    visitor(item, path);
    _walkLayout(_getChildren(item) || [], visitor, path);
  });
}

function _collectProjectIssues() {
  const issues = [];
  const globalState = new Set(Object.keys(_config.global?.state || {}));
  const globalComputed = new Set(Object.keys(_config.global?.computed || {}));
  [...globalState].filter(name => globalComputed.has(name)).forEach(name => {
    issues.push({ scope: 'global', owner: 'global', variableName: name, message: `Global variable "${name}" exists in State and Computed.` });
  });
  Object.entries(_config.global?.computed || {}).forEach(([name, entry]) => {
    const expression = typeof entry === 'string' ? entry : entry?.eval;
    if (!String(expression || '').trim()) issues.push({ scope: 'global', owner: 'global', variableName: name, varKind: 'computed', message: `Computed variable "${name}" has no expression.` });
  });

  const pageIds = new Map((_config.pages || []).map((page, pageIndex) => [page.id, pageIndex]));
  const seenPageIds = new Set();
  (_config.pages || []).forEach((page, pageIndex) => {
    if (!String(page.label || '').trim()) issues.push({ scope: 'page', pageIndex, message: 'Page label is empty.' });
    if (!String(page.id || '').trim()) issues.push({ scope: 'page', pageIndex, message: 'Page ID is empty.' });
    else if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(page.id)) issues.push({ scope: 'page', pageIndex, message: `Page ID "${page.id}" is not a valid JavaScript identifier.` });
    else if (seenPageIds.has(page.id)) issues.push({ scope: 'page', pageIndex, message: `Page ID "${page.id}" is duplicated.` });
    else seenPageIds.add(page.id);

    const pageState = new Set(Object.keys(page.state || {}));
    const pageComputed = new Set(Object.keys(page.computed || {}));
    [...pageState].filter(name => pageComputed.has(name)).forEach(name => {
      issues.push({ scope: 'page', pageIndex, owner: pageIndex, variableName: name, message: `Variable "${name}" exists in State and Computed.` });
    });
    Object.entries(page.computed || {}).forEach(([name, entry]) => {
      const expression = typeof entry === 'string' ? entry : entry?.eval;
      if (!String(expression || '').trim()) issues.push({ scope: 'page', pageIndex, owner: pageIndex, variableName: name, varKind: 'computed', message: `Computed variable "${name}" has no expression.` });
    });

    const seenHookIds = new Set();
    (page.hooks || []).forEach((hook, hookIndex) => {
      const issueScope = { scope: 'page', pageIndex, hookIndex };
      const id = String(hook?.id || '').trim();
      if (!id) issues.push({ ...issueScope, message: 'Event ID is empty.' });
      else if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) issues.push({ ...issueScope, message: `Event ID "${id}" is not a valid JavaScript identifier.` });
      else if (seenHookIds.has(id)) issues.push({ ...issueScope, message: `Event ID "${id}" is duplicated on this page.` });
      else seenHookIds.add(id);
      if (!String(hook?.watch || '').trim()) issues.push({ ...issueScope, message: `Event "${id || hookIndex + 1}" has no Watch expression.` });
      if (!Array.isArray(hook?.commands)) issues.push({ ...issueScope, message: `Event "${id || hookIndex + 1}" commands must be a list.` });
      else if (hook.commands.every(command => !String(command || '').trim())) issues.push({ ...issueScope, message: `Event "${id || hookIndex + 1}" has no commands.` });
    });

    const allNames = new Set([...globalState, ...globalComputed, ...pageState, ...pageComputed]);
    const stateNames = new Set([...globalState, ...pageState]);
    _walkLayout(page.layout, (item, path) => {
      const type = String(item.type || '').toLowerCase();
      if ((MUTABLE_BIND_TYPES.has(type) || READ_BIND_TYPES.has(type)) && !item.var) {
        issues.push({ scope: 'page', pageIndex, path, message: `${item.type || 'Component'} has no variable binding.` });
      } else if (item.var && !allNames.has(item.var)) {
        issues.push({ scope: 'page', pageIndex, path, message: `${item.type || 'Component'} references missing variable "${item.var}".` });
      } else if (item.var && MUTABLE_BIND_TYPES.has(type) && !stateNames.has(item.var)) {
        issues.push({ scope: 'page', pageIndex, path, message: `${item.type} cannot write to Computed variable "${item.var}".` });
      }

    });
  });
  issues.push(..._collectPagesReferenceIssues(pageIds));
  issues.push(..._collectVariableCycleIssues());
  return issues;
}

function _collectPagesReferenceIssues(pageIds) {
  const issues = [];
  const seen = new Set();
  const inspectExpression = (value, issueScope) => {
    if (typeof value !== 'string') return;
    for (const match of value.matchAll(/\bPages\.([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
        const [, pageId, variableName] = match;
        const targetIndex = pageIds.get(pageId);
        const targetPage = targetIndex === undefined ? null : _config.pages[targetIndex];
        const source = issueScope.variableName
          || issueScope.path?.join('.')
          || (Number.isInteger(issueScope.hookIndex) ? `hook:${issueScope.hookIndex}` : 'scope');
        const key = `${issueScope.scope}:${issueScope.pageIndex ?? 'global'}:${source}:${pageId}.${variableName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!targetPage) {
          issues.push({ ...issueScope, message: `Pages.${pageId} references an unknown Page ID.` });
        } else if (!Object.prototype.hasOwnProperty.call(targetPage.state || {}, variableName)
          && !Object.prototype.hasOwnProperty.call(targetPage.computed || {}, variableName)) {
          issues.push({ ...issueScope, message: `Pages.${pageId}.${variableName} references an unknown variable.` });
        }
    }
  };
  const inspectCommands = (value, issueScope) => {
    if (Array.isArray(value)) value.forEach(command => inspectExpression(command, issueScope));
    else inspectExpression(value, issueScope);
  };
  const inspectInterpolations = (value, issueScope) => {
    if (typeof value !== 'string') return;
    for (const match of value.matchAll(/\$\{([\s\S]*?)\}/g)) {
      inspectExpression(match[1], issueScope);
    }
  };

  Object.entries(_config.global?.computed || {}).forEach(([name, entry]) => {
    inspectExpression(typeof entry === 'string' ? entry : entry?.eval, {
      scope: 'global', owner: 'global', variableName: name, varKind: 'computed',
    });
  });
  (_config.pages || []).forEach((page, pageIndex) => {
    Object.entries(page.computed || {}).forEach(([name, entry]) => {
      inspectExpression(typeof entry === 'string' ? entry : entry?.eval, {
        scope: 'page', pageIndex, owner: pageIndex, variableName: name, varKind: 'computed',
      });
    });
    (page.hooks || []).forEach((hook, hookIndex) => {
      const issueScope = { scope: 'page', pageIndex, hookIndex };
      inspectExpression(hook?.watch, issueScope);
      inspectExpression(hook?.condition, issueScope);
      inspectCommands(hook?.commands, issueScope);
    });
    _walkLayout(page.layout, (item, path) => {
      const issueScope = { scope: 'page', pageIndex, path };
      ['onclick', 'onrightclick', 'onupdate'].forEach(field => inspectCommands(item?.[field], issueScope));
      ['label', 'text', 'content', 'tooltip', 'color', 'borderColor'].forEach(field => inspectInterpolations(item?.[field], issueScope));
    });
  });
  return issues;
}

function _collectVariableCycleIssues() {
  const nodes = new Map();
  const addScope = (scope, prefix, issueScope, owner) => {
    Object.entries(scope?.state || {}).forEach(([name, entry]) => {
      nodes.set(`${prefix}.${name}`, {
        expression: null,
        issueScope: { ...issueScope, owner, variableName: name, varKind: 'state' },
        entry,
      });
    });
    Object.entries(scope?.computed || {}).forEach(([name, entry]) => {
      nodes.set(`${prefix}.${name}`, {
        expression: typeof entry === 'string' ? entry : entry?.eval || '',
        issueScope: { ...issueScope, owner, variableName: name, varKind: 'computed' },
      });
    });
  };
  addScope(_config.global, 'Global', { scope: 'global' }, 'global');
  (_config.pages || []).forEach((page, pageIndex) => {
    addScope(page, `Pages.${page.id}`, { scope: 'page', pageIndex }, pageIndex);
  });

  const dependencies = (nodeId, expression) => {
    if (!expression) return [];
    const result = new Set();
    const pagePrefix = nodeId.startsWith('Pages.') ? nodeId.split('.').slice(0, 2).join('.') : null;
    for (const match of String(expression).matchAll(/\bGlobal\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      const target = `Global.${match[1]}`;
      if (nodes.has(target)) result.add(target);
    }
    if (pagePrefix) {
      for (const match of String(expression).matchAll(/\bPage\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
        const target = `${pagePrefix}.${match[1]}`;
        if (nodes.has(target)) result.add(target);
      }
    }
    for (const match of String(expression).matchAll(/\bPages\.([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      const target = `Pages.${match[1]}.${match[2]}`;
      if (nodes.has(target)) result.add(target);
    }
    return [...result];
  };

  const issues = [];
  const completed = new Set();
  const visiting = new Set();
  const reported = new Set();
  const visit = (nodeId, path = []) => {
    if (completed.has(nodeId)) return;
    if (visiting.has(nodeId)) {
      const start = path.indexOf(nodeId);
      const cycle = [...path.slice(Math.max(0, start)), nodeId];
      const signature = [...new Set(cycle)].sort().join('|');
      if (!reported.has(signature)) {
        reported.add(signature);
        issues.push({ ...nodes.get(nodeId).issueScope, message: `Variable cycle: ${cycle.join(' → ')}.` });
      }
      return;
    }
    visiting.add(nodeId);
    for (const dependency of dependencies(nodeId, nodes.get(nodeId)?.expression)) {
      visit(dependency, [...path, nodeId]);
    }
    visiting.delete(nodeId);
    completed.add(nodeId);
  };
  nodes.forEach((_node, nodeId) => visit(nodeId));
  return issues;
}

function _updateValidationUI(precomputedIssues = null) {
  const issues = precomputedIssues || _collectProjectIssues();
  _latestProjectIssues = issues;
  const binding = document.querySelector('#propertyPanel [data-prop="var"]');
  if (binding && _selection.kind === 'element') {
    clearFormErrors(binding.closest('.input-group'));
    const issue = issues.find(issue => issue.pageIndex === _selectedPageIndex && Array.isArray(issue.path) && _samePath(issue.path, _selection.path));
    if (issue) setFieldError(binding, issue.message, false);
  }
  const status = document.getElementById('studioValidationStatus');
  if (status) {
    status.textContent = issues.length ? `${issues.length} project issue${issues.length === 1 ? '' : 's'}` : 'Project valid';
    status.classList.toggle('has-issues', issues.length > 0);
    status.title = issues.slice(0, 12).map(issue => issue.message).join('\n');
  }

  const globalIssues = issues.filter(issue => issue.scope === 'global');
  const globalBadge = document.getElementById('globalIssuesBadge');
  if (globalBadge) {
    globalBadge.hidden = globalIssues.length === 0;
    globalBadge.textContent = String(globalIssues.length);
    globalBadge.title = globalIssues.map(issue => issue.message).join('\n');
  }

  document.querySelectorAll('[data-page-issues]').forEach(badge => {
    const pageIssues = issues.filter(issue => issue.pageIndex === Number(badge.dataset.pageIssues));
    badge.hidden = pageIssues.length === 0;
    badge.textContent = String(pageIssues.length);
    badge.title = pageIssues.map(issue => issue.message).join('\n');
  });

  document.querySelectorAll('[data-page-variable-issues]').forEach(badge => {
    const pageIndex = Number(badge.dataset.pageVariableIssues);
    const variableIssues = issues.filter(issue => issue.pageIndex === pageIndex && issue.variableName);
    badge.hidden = variableIssues.length === 0;
    badge.textContent = String(variableIssues.length);
    badge.title = variableIssues.map(issue => issue.message).join('\n');
  });

  document.querySelectorAll('[data-page-layout-issues]').forEach(badge => {
    const pageIndex = Number(badge.dataset.pageLayoutIssues);
    const layoutIssues = issues.filter(issue => issue.pageIndex === pageIndex && Array.isArray(issue.path));
    badge.hidden = layoutIssues.length === 0;
    badge.textContent = String(layoutIssues.length);
    badge.title = layoutIssues.map(issue => issue.message).join('\n');
  });

  document.querySelectorAll('[data-page-hook-issues]').forEach(badge => {
    const pageIndex = Number(badge.dataset.pageHookIssues);
    const hookIssues = issues.filter(issue => issue.pageIndex === pageIndex && Number.isInteger(issue.hookIndex));
    badge.hidden = hookIssues.length === 0;
    badge.textContent = String(hookIssues.length);
    badge.title = hookIssues.map(issue => issue.message).join('\n');
  });

  document.querySelectorAll('[data-variable-issue-name]').forEach(badge => {
    const variableIssues = issues.filter(issue => (
      String(issue.owner) === badge.dataset.variableIssueOwner
      && issue.variableName === badge.dataset.variableIssueName
      && (!issue.varKind || issue.varKind === badge.dataset.variableIssueKind)
    ));
    badge.hidden = variableIssues.length === 0;
    badge.textContent = String(variableIssues.length);
    badge.title = variableIssues.map(issue => issue.message).join('\n');
    badge.closest('.var-item')?.classList.toggle('has-issues', variableIssues.length > 0);
  });

  document.querySelectorAll('[data-element-issue-path]').forEach(badge => {
    const pageIndex = Number(badge.dataset.elementIssuePage);
    const path = badge.dataset.elementIssuePath.split('.').filter(Boolean).map(Number);
    const elementIssues = issues.filter(issue => issue.pageIndex === pageIndex && _samePath(issue.path, path));
    badge.hidden = elementIssues.length === 0;
    badge.textContent = String(elementIssues.length);
    badge.title = elementIssues.map(issue => issue.message).join('\n');
    badge.closest('.builder-block')?.classList.toggle('has-issues', elementIssues.length > 0);
  });

  document.querySelectorAll('[data-hook-issue-index]').forEach(badge => {
    const pageIndex = Number(badge.dataset.hookIssuePage);
    const hookIndex = Number(badge.dataset.hookIssueIndex);
    const hookIssues = issues.filter(issue => issue.pageIndex === pageIndex && issue.hookIndex === hookIndex);
    badge.hidden = hookIssues.length === 0;
    badge.textContent = String(hookIssues.length);
    badge.title = hookIssues.map(issue => issue.message).join('\n');
    badge.closest('.hook-item')?.classList.toggle('has-issues', hookIssues.length > 0);
  });
}

function _truncate(str, len) {
  const text = String(str ?? '');
  return text.length > len ? `${text.slice(0, len)}...` : text;
}

function _notify() {
  _recordHistory();
  _updateValidationUI();
  if (_onConfigChange) _onConfigChange(_config);
}

function _esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function _attr(str) {
  return _esc(str).replace(/'/g, '&#39;');
}

function _toggleBuilderCollapse(pageIndex, path) {
  const key = _builderCollapseKey(pageIndex, path);
  const willCollapse = !_collapsedBuilderPaths.has(key);
  if (willCollapse) _collapsedBuilderPaths.add(key);
  else _collapsedBuilderPaths.delete(key);

  if (willCollapse && pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout' && _selection.kind === 'element' && _isDescendantPath(_selection.path, path)) {
    _selection = { kind: 'element', path };
  }

  _renderBuilder(pageIndex);
  if (pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout') _renderPropertyPanel();
}

function _setAllBuilderCollapsed(pageIndex, collapsed) {
  const page = _config.pages?.[pageIndex];
  if (!page) return;
  const paths = _collectContainerPaths(page.layout || []);

  if (collapsed) {
    paths.forEach(path => _collapsedBuilderPaths.add(_builderCollapseKey(pageIndex, path)));
    if (pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout' && _selection.kind === 'element') {
      const selectedContainer = paths.find(path => _samePath(path, _selection.path));
      const selectedParent = paths
        .filter(path => _isDescendantPath(_selection.path, path))
        .sort((a, b) => b.length - a.length)[0];
      if (!selectedContainer && selectedParent) {
        _selection = { kind: 'element', path: selectedParent };
      }
    }
  } else {
    paths.forEach(path => _collapsedBuilderPaths.delete(_builderCollapseKey(pageIndex, path)));
  }

  _renderBuilder(pageIndex);
  if (pageIndex === _selectedPageIndex && _activeWorkspace === 'screen-layout') _renderPropertyPanel();
}

function _infoTip(text) {
  return `<span class="info-tip" tabindex="0" data-tooltip="${_attr(text)}" aria-label="${_attr(text)}">?</span>`;
}

function _installTooltips() {
  if (_tooltipsInstalled) return;
  _tooltipsInstalled = true;

  addTrackedListener(document, 'mouseover', _showTooltipFromEvent);
  addTrackedListener(document, 'focusin', _showTooltipFromEvent);
  addTrackedListener(document, 'mouseout', _hideTooltipFromEvent);
  addTrackedListener(document, 'focusout', _hideTooltipFromEvent);
  addTrackedListener(document, 'keydown', e => {
    if (e.key === 'Escape') _hideTooltip();
  });
}

function _showTooltipFromEvent(e) {
  const target = e.target.closest?.('[data-tooltip]');
  if (!target) return;
  _showTooltip(target);
}

function _hideTooltipFromEvent(e) {
  const target = e.target.closest?.('[data-tooltip]');
  if (!target) return;
  if (e.relatedTarget && target.contains(e.relatedTarget)) return;
  _hideTooltip();
}

function _showTooltip(target) {
  const text = target.dataset.tooltip;
  if (!text) return;

  if (!_tooltipEl) {
    _tooltipEl = document.createElement('div');
    _tooltipEl.id = 'floatingTooltip';
    _tooltipEl.className = 'floating-tooltip';
    _tooltipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(_tooltipEl);
  }

  _tooltipEl.textContent = text;
  _tooltipEl.classList.add('visible');
  target.setAttribute('aria-describedby', 'floatingTooltip');

  const rect = target.getBoundingClientRect();
  const tooltipRect = _tooltipEl.getBoundingClientRect();
  const gap = 8;
  const left = Math.min(
    window.innerWidth - tooltipRect.width - gap,
    Math.max(gap, rect.left + rect.width / 2 - tooltipRect.width / 2)
  );
  let top = rect.bottom + gap;
  if (top + tooltipRect.height > window.innerHeight - gap) {
    top = rect.top - tooltipRect.height - gap;
  }
  if (top < gap) top = gap;

  _tooltipEl.style.left = `${left}px`;
  _tooltipEl.style.top = `${top}px`;
}

function _hideTooltip() {
  document.querySelectorAll('[aria-describedby="floatingTooltip"]').forEach(el => {
    el.removeAttribute('aria-describedby');
  });
  if (_tooltipEl) _tooltipEl.classList.remove('visible');
}

function _emptyState(msg) {
  return `<div class="empty-state">${_esc(msg)}</div>`;
}
