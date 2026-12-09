/**
 * configModal.js — point d'entrée principal du modal de configuration
 *
 * Responsabilités :
 *   - Bootstrap OBR.onReady
 *   - Orchestration des onglets
 *   - Save / Cancel
 *   - Sync JSON <=> project studio
 *
 * La logique détaillée est dans src/configModal/ :
 *   utils.js | treeEditor.js | rawJsonEditor.js |
 *   debugMode.js | tokenHelper.js
 */

import OBR from "@owlbear-rodeo/sdk";
import { MODAL_LABEL, loadConfig, saveStoredConfig } from "./config.js";
import { normalizeConfig, prepareConfigForSave } from "./configSchema.js";
import { createDebugLogger } from "./debugMode.js";
import { loadConfigFile } from "./configLoader.js";

import {
  addTrackedListener,
  cleanupAllListeners,
  formatConfig,
  parseConfig,
} from "./configModal/utils.js";
import { formatValidationErrors, validateConfigShape } from "./configValidation.js";
import { navigateTabs } from './ui/tabNavigation.js';
import { enhanceForm, setFieldError, clearFieldError } from './configModal/formFeedback.js';

import { initDebugModeUI } from "./configModal/debugMode.js";
import { initTokenHelperUI, refresh as refreshTokenHelper } from "./configModal/tokenHelper.js";
import { initGoogleSheetsUI, saveGoogleSheetsInputs, validateGoogleSheets } from "./configModal/googleSheets.js";

const logger = createDebugLogger('configModal');

// ── State ─────────────────────────────────────────────────────────────────────

let currentConfig = null;
let currentTab = 'editor';
let rawJsonEditorModule = null;
let rawJsonEditorPromise = null;
let projectEditorModule = null;
let projectEditorPromise = null;
let projectEditorMounted = false;
let themeUnsubscribe = null;
let isDirty = false;
let savedConfigFingerprint = '';
let inspectorDraft = false;
let credentialsDirty = false;
let saving = false;

function _showMessage(message, kind = 'info') {
  const element = document.getElementById('editorMessage');
  element.hidden = false;
  element.textContent = message;
  element.dataset.kind = kind;
  element.setAttribute('role', kind === 'error' ? 'alert' : 'status');
}

function _configFingerprint(config) {
  try { return JSON.stringify(prepareConfigForSave(normalizeConfig(config))); }
  catch { return ''; }
}

function _setDirty(next = true) {
  isDirty = Boolean(next || inspectorDraft || credentialsDirty);
  const indicator = document.getElementById('dirtyIndicator');
  if (indicator) {
    indicator.hidden = false;
    indicator.textContent = inspectorDraft ? 'Field edits pending' : isDirty ? 'Unsaved changes' : 'All changes saved';
    indicator.classList.toggle('is-dirty', isDirty);
    indicator.setAttribute('role', 'status');
  }
  document.title = `${isDirty ? '• ' : ''}Macro Hero Studio`;
}

// ── Owlbear theme sync ───────────────────────────────────────────────────────

function _applyOwlbearTheme(theme) {
  const isLight = theme?.mode === 'LIGHT';
  const root = document.documentElement;
  const rawEditorHost = document.getElementById('jsonEditorHost');

  root.classList.toggle('mh-light', isLight);
  root.classList.toggle('mh-dark', !isLight);
  rawEditorHost?.classList.toggle('jse-theme-dark', !isLight);

  if (theme?.primary) {
    const accent = isLight
      ? (theme.primary.main || '#7c3aed')
      : (theme.primary.light || theme.primary.main || '#c8adff');
    const accentDim = isLight
      ? (theme.primary.dark || theme.primary.main || '#6d28d9')
      : (theme.primary.main || theme.primary.light || '#a78bfa');

    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-dim', accentDim);
  }

  logger.log(`Applied Owlbear ${isLight ? 'light' : 'dark'} theme`);
}

async function _initThemeSync() {
  try {
    _applyOwlbearTheme(await OBR.theme.getTheme());
    themeUnsubscribe?.();
    themeUnsubscribe = OBR.theme.onChange(_applyOwlbearTheme);
  } catch (error) {
    logger.warn('Theme API unavailable; keeping the default dark theme:', error);
  }
}

// ── Tab management ────────────────────────────────────────────────────────────

async function switchTab(tabName) {
  try {
    await _captureCurrentTabState();
  } catch (e) {
    logger.error('Error syncing current tab:', e);
    if (currentTab === 'json') setFieldError('cfgArea', e.message);
    _showMessage('Cannot switch tab yet: ' + e.message, 'error');
    return;
  }

  currentTab = tabName;
  document.querySelectorAll('.tabs .tab').forEach(tab => {
    const active = tab.dataset.tab === tabName;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('.tab-content').forEach(panel => {
    const active = panel.id === `${tabName}-tab`;
    panel.classList.toggle('active', active);
    panel.setAttribute('aria-hidden', String(!active));
  });

  if (tabName === 'editor') {
    await _mountBuilder();
  }
  if (tabName === 'json') {
    _syncEditorToJson();
    try {
      const rawJsonEditor = await _loadRawJsonEditor();
      rawJsonEditor.ensureRawJsonEditor();
      rawJsonEditor.syncRawJsonEditorFromTextarea();
      enhanceForm(document.getElementById('json-tab'));
      _setRawEditorFallback(false);
    } catch (e) {
      logger.warn('Enhanced JSON editor unavailable; using plain text mode:', e);
      _setRawEditorFallback(true, e?.message);
    }
  }
  if (tabName === 'tokens') refreshTokenHelper();
}

async function _captureCurrentTabState() {
  if (!currentConfig) return;
  if (currentTab === 'editor' && projectEditorModule && projectEditorMounted) {
    currentConfig = normalizeConfig(projectEditorModule.buildConfigFromEditor());
  }
  if (currentTab === 'json') {
    currentConfig = await _parseRawConfig({ validateShape: false });
  }
}

// ── JSON <=> Builder sync ─────────────────────────────────────────────────────

function _syncEditorToJson() {
  try {
    _setRawJsonText(formatConfig(prepareConfigForSave(currentConfig)));
  } catch (e) {
    logger.error('Error exporting config:', e);
    _showMessage('Error exporting config: ' + e.message, 'error');
  }
}

async function _syncJsonToEditor() {
  try {
    const parsed = await _parseRawConfig();

    if (!parsed.global) parsed.global = { title: 'Macro Hero', width: 600, height: 600, state: {}, computed: {} };
    if (!Array.isArray(parsed.pages)) parsed.pages = [];
    parsed.pages = parsed.pages.map(p => {
      if (!p) return { label: 'Page', state: {}, computed: {}, layout: [] };
      if (!Array.isArray(p.layout)) p.layout = [];
      return p;
    });

    currentConfig = parsed;
    _setDirty(true);
    if (projectEditorModule && projectEditorMounted) {
      projectEditorModule.rerenderEditor(currentConfig);
    }
    _showMessage('JSON applied to Studio.', 'success');
  } catch (e) {
    setFieldError('cfgArea', e.message);
    _showMessage('Invalid JSON: ' + e.message, 'error');
  }
}

async function _parseRawConfig({ validateShape = true } = {}) {
  const text = rawJsonEditorModule
    ? rawJsonEditorModule.getRawJsonText()
    : document.getElementById('cfgArea')?.value || '';
  const parsed = normalizeConfig(parseConfig(text));
  if (validateShape) {
    const validation = validateConfigShape(prepareConfigForSave(parsed));
    if (!validation.valid) {
      throw new Error(formatValidationErrors(validation.errors));
    }
  }
  return parsed;
}

async function _mountBuilder() {
  if (!currentConfig) {
    _showBuilderStatus('Opening project…', 'Waiting for the saved configuration.');
    return;
  }

  try {
    _showBuilderStatus('Opening project…', 'Preparing the workspace.');
    const projectEditor = await _loadProjectEditor();
    if (!projectEditorMounted) {
      projectEditor.initEditor(currentConfig, _setConfigFromBuilder);
      projectEditorMounted = true;
    } else {
      projectEditor.rerenderEditor(currentConfig);
    }
  } catch (e) {
    logger.error('Project studio mount failed:', e);
    _showBuilderStatus('Studio failed to load.', e?.message || String(e), true);
  }
}

function _setConfigFromBuilder(config) {
  currentConfig = normalizeConfig(config);
  _setDirty(_configFingerprint(currentConfig) !== savedConfigFingerprint);
}

function _setRawJsonText(text) {
  const textarea = document.getElementById('cfgArea');
  if (textarea) textarea.value = text;
  if (rawJsonEditorModule) {
    rawJsonEditorModule.setRawJsonValue(text);
  }
}

async function _loadRawJsonEditor() {
  if (!rawJsonEditorPromise) {
    rawJsonEditorPromise = import("./configModal/rawJsonEditor.js")
      .then(module => {
        rawJsonEditorModule = module;
        return module;
      })
      .catch(error => {
        rawJsonEditorPromise = null;
        throw error;
      });
  }
  return rawJsonEditorPromise;
}

async function _prepareRawJsonEditor() {
  try {
    await _loadRawJsonEditor();
  } catch (error) {
    logger.warn('JSON editor preload failed; plain text mode remains available:', error);
  }
}

function _setRawEditorFallback(enabled, detail = '') {
  const textarea = document.getElementById('cfgArea');
  const host = document.getElementById('jsonEditorHost');
  const status = document.getElementById('jsonEditorStatus');

  textarea?.classList.toggle('raw-config-source-fallback', enabled);
  host?.classList.toggle('is-unavailable', enabled);

  if (enabled && status) {
    status.textContent = detail
      ? `Plain text mode. Enhanced editor unavailable: ${detail}`
      : 'Plain text mode.';
    status.className = 'json-editor-status error';
  } else if (status?.textContent?.startsWith('Plain text mode.')) {
    status.textContent = '';
    status.className = 'json-editor-status';
  }
}

async function _loadProjectEditor() {
  if (!projectEditorPromise) {
    projectEditorPromise = import("./configModal/treeEditor.js")
      .then(module => {
        projectEditorModule = module;
        return module;
      });
  }
  return projectEditorPromise;
}

function _showBuilderStatus(title, detail = '', isError = false, force = false) {
  const host = document.getElementById('pageEditorContainer');
  if (!host || (projectEditorMounted && !force)) return;

  host.replaceChildren();
  const box = document.createElement('div');
  box.className = `studio-loading${isError ? ' error' : ''}`;

  const heading = document.createElement('strong');
  heading.textContent = title;
  box.appendChild(heading);

  if (detail) {
    const small = document.createElement('small');
    small.textContent = detail;
    box.appendChild(small);
  }

  host.appendChild(box);
}

// ── Load Default Config ────────────────────────────────────────────────────────

async function _loadDefaultConfig() {
  try {
    logger.log('Loading default config...');
    const defaultConfig = await loadConfigFile('/default');
    
    if (!defaultConfig) {
      _showMessage('Default config not found.', 'error');
      return;
    }

    // Confirm before overwriting
    if (!confirm('Load default configuration? Your current changes will be replaced.')) {
      return;
    }

    // Update internal state
    currentConfig = normalizeConfig(defaultConfig);
    _setDirty(true);

    // Sync to JSON tab
    _setRawJsonText(formatConfig(prepareConfigForSave(currentConfig)));

    // Sync to Studio tab
    if (projectEditorModule && projectEditorMounted) {
      projectEditorModule.rerenderEditor(currentConfig);
    }

    logger.log('Default config loaded');
    _showMessage('Default configuration loaded. Save to keep these changes.', 'success');
  } catch (e) {
    logger.error('Error loading default config:', e);
    _showMessage('Error loading default config: ' + e.message, 'error');
  }
}

// ── Save / Cancel ─────────────────────────────────────────────────────────────

async function _closeModal(data) {
  cleanupAllListeners();
  themeUnsubscribe?.();
  themeUnsubscribe = null;
  if (data) {
    const attempts = [
      { opts: { destination: 'LOCAL' }, desc: 'LOCAL' },
      { opts: { destination: 'ROOM' }, desc: 'ROOM' },
      { opts: { destination: 'ALL' },  desc: 'ALL'  },
      { opts: undefined,               desc: 'default' }
    ];
    let sent = false;
    for (const { opts, desc } of attempts) {
      try {
        if (opts) await OBR.broadcast.sendMessage('macrohero.config.result', data, opts);
        else      await OBR.broadcast.sendMessage('macrohero.config.result', data);
        logger.log(`broadcast succeeded (${desc})`);
        sent = true;
        break;
      } catch (err) {
        logger.warn(`broadcast failed (${desc}):`, err);
      }
    }
    if (!sent) logger.error('All broadcast attempts failed');
  }
  try { await OBR.modal.close(MODAL_LABEL); } catch (err) { logger.warn('modal.close failed:', err); }
}



// ── Bootstrap ─────────────────────────────────────────────────────────────────

OBR.onReady(() => {
  logger.log('=== Config Modal Ready ===');
  _showBuilderStatus('Opening project…', 'Loading configuration.');

  initGoogleSheetsUI();

  Promise.all([_initThemeSync(), loadConfig()]).then(([, cfg]) => {
    currentConfig = cfg;
    savedConfigFingerprint = _configFingerprint(cfg);

    _setRawJsonText(JSON.stringify(prepareConfigForSave(cfg), null, 2));
    document.querySelectorAll('.tab').forEach(tab => {
      tab.id = `studio-tab-${tab.dataset.tab}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `${tab.dataset.tab}-tab`);
      const panel = document.getElementById(`${tab.dataset.tab}-tab`);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      addTrackedListener(tab, 'click', e => { e.preventDefault(); switchTab(tab.dataset.tab).catch(err => logger.error('Tab switch failed:', err)); });
    });
    const tabs = document.querySelector('.tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Studio views');
    tabs.onkeydown = navigateTabs;
    enhanceForm(document.getElementById('configForm'));

    document.getElementById('syncFromJson').onclick = () => _syncJsonToEditor().catch(err => {
      logger.error('JSON sync failed:', err);
      _showMessage('Invalid JSON: ' + err.message, 'error');
    });
    document.getElementById('saveBtn').onclick = async () => {
      if (saving) return;
      saving = true;
      const saveButton = document.getElementById('saveBtn');
      saveButton.disabled = true;
      saveButton.textContent = 'Saving…';
      saveButton.setAttribute('aria-busy', 'true');
      logger.log('Save clicked');
      try {
        let config;
        if (currentTab === 'json') {
          config = await _parseRawConfig();
        } else if (currentTab === 'editor' && projectEditorModule && projectEditorMounted) {
          config = normalizeConfig(projectEditorModule.buildConfigFromEditor());
        } else {
          config = currentConfig;
        }

        const gsErrEl = document.getElementById('gsheetsError');
        if (gsErrEl) gsErrEl.style.display = 'none';

        const gsError = validateGoogleSheets(config);
        if (gsError) {
          if (gsErrEl) { gsErrEl.textContent = gsError; gsErrEl.style.display = 'block'; }
          await switchTab('integrations');
          setFieldError('apiKeyInput', gsError);
          throw new Error(gsError);
        }

        const validation = validateConfigShape(prepareConfigForSave(config));
        if (!validation.valid) throw new Error(formatValidationErrors(validation.errors));
        saveGoogleSheetsInputs();
        const pageIdRenames = projectEditorMounted ? projectEditorModule.getPageIdRenames(config) : {};
        if (!await saveStoredConfig(config, { pageIdRenames })) throw new Error('Could not save the configuration to IndexedDB.');
        savedConfigFingerprint = _configFingerprint(config);
        inspectorDraft = false;
        credentialsDirty = false;
        _setDirty(false);
        logger.log('Config committed to IndexedDB');
        await _closeModal({ savedFromModal: true, gsheetUpdated: true });
      } catch (e) {
        logger.error('Save error:', e);
        if (currentTab === 'json') setFieldError('cfgArea', e.message);
        _showMessage('Could not save: ' + e.message, 'error');
      } finally {
        saving = false;
        saveButton.disabled = false;
        saveButton.textContent = 'Save';
        saveButton.setAttribute('aria-busy', 'false');
      }
    };

    document.getElementById('loadDefaultBtn').onclick = _loadDefaultConfig;

    document.getElementById('cancelBtn').onclick = () => {
      if (isDirty && !confirm('Discard unsaved changes?')) return;
      _closeModal({ cancelled: true });
    };

    addTrackedListener(document.getElementById('cfgArea'), 'input', () => _setDirty(true));
    addTrackedListener(document, 'macrohero:raw-json-change', () => { clearFieldError('cfgArea'); _setDirty(true); });
    addTrackedListener(document.getElementById('apiKeyInput'), 'input', () => { credentialsDirty = true; _setDirty(true); });
    addTrackedListener(document, 'macrohero:inspector-draft', event => {
      inspectorDraft = event.detail.dirty;
      _setDirty(_configFingerprint(currentConfig) !== savedConfigFingerprint);
    });
    addTrackedListener(window, 'beforeunload', event => {
      if (!isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    });
    addTrackedListener(window, 'keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      document.getElementById('saveBtn')?.click();
    });

    _setDirty(false);

    initDebugModeUI();
    initTokenHelperUI();
    refreshTokenHelper().catch(() => {});

    switchTab(currentTab)
      .then(() => {
        // Warm the editor after the Studio has mounted so the first tab switch
        // is instant without competing with the initial builder bundle.
        const preload = () => void _prepareRawJsonEditor();
        if ('requestIdleCallback' in window) {
          window.requestIdleCallback(preload, { timeout: 1500 });
        } else {
          window.setTimeout(preload, 250);
        }
      })
      .catch(err => logger.error('Initial tab switch failed:', err));
  }).catch(err => {
    logger.error('Error loading config in modal:', err);
    _showBuilderStatus('Configuration failed to load.', err?.message || String(err), true);
  });
});
