import OBR from './sdk.js';
import { normalizeConfig } from '/src/configSchema.js';
import { initUI, disposeUI, setGlobalVariables, reloadCurrentPage, updateConfig } from '/src/ui.js';
import { variableStore } from '/src/stores/VariableStore.js';
import { variableEngine } from '/src/engines/VariableEngine.js';
import { getExpressionContext } from '/src/expressionHelpers.js';
import { configureRuntimeStateStorage, flushPendingChanges } from '/src/storage.js';
import { eventBus } from '/src/events/EventBus.js';
import { ComponentRegistry } from '/src/ui/ComponentRegistry.js';
import { mountHeaderIcons } from '/src/ui/headerIcons.js';

window.OBR = OBR;
mountHeaderIcons();
const integrations = getExpressionContext();
integrations.GoogleSheets.getRange = async () => [20, 15, 12, 10, 18];
integrations.GoogleSheets.getValue = async (_sheet, _tab, range) => range === 'R9' ? 3 : 2;
integrations.OwlTrackers.getValue = async () => 0;

window.harness = {
  integrations, variableStore, variableEngine, eventBus, ComponentRegistry,
  disposeUI, reloadCurrentPage, updateConfig, flushPendingChanges,
  async mount(raw) {
    disposeUI();
    const config = normalizeConfig(raw);
    await configureRuntimeStateStorage(config);
    variableStore.setConfig(config);
    const global = await variableEngine.resolveVariables(config.global, {}, null, { scope: 'global' });
    config._resolvedGlobal = global;
    setGlobalVariables(global);
    initUI(config);
    return config;
  },
};
document.getElementById('reloadBtn').onclick = reloadCurrentPage;
document.getElementById('configBtn').onclick = () => { window.settingsOpened = true; };
