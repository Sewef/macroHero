// config.js
import OBR from "@owlbear-rodeo/sdk";
import { configureRuntimeStateStorage, loadAllRuntimeState, flushPendingChanges } from "./storage.js";
import { createDebugLogger } from "./debugMode.js";
import { loadConfigFile } from "./configLoader.js";
import { deepClone } from "./utils.js";
import { CONFIG_SCHEMA_VERSION, normalizeConfig } from "./configSchema.js";

import { mergeRuntimeStateIntoConfig } from "./variableScope.js";
import { readProject, writeProject } from './persistence.js';

export const MODAL_LABEL = "macrohero.config";

// Debug logger
const logger = createDebugLogger('config');

// Track broadcast subscriptions for cleanup
let broadcastSubscriptions = [];

/**
 * Register a broadcast subscription for cleanup
 */
function registerBroadcastSub(unsubscribeFunc) {
  broadcastSubscriptions.push(unsubscribeFunc);
}

/**
 * Clean up all broadcast subscriptions
 */
function cleanupBroadcastSubscriptions() {
  broadcastSubscriptions.forEach(unsub => {
    try { unsub?.(); } catch (e) { /* ignore */ }
  });
  broadcastSubscriptions = [];
  logger.log("Cleaned up broadcast subscriptions");
}

let isOBRReady = false;
let currentPlayerId = null;

OBR.onReady(async () => {
    isOBRReady = true;
    logger.log("SDK ready");
    try {
        currentPlayerId = await OBR.player.getId();
        logger.log(`Player ID: ${currentPlayerId}`);
    } catch (error) {
        logger.error('Failed to get player ID:', error);
    }
});

// Helper to ensure OBR is ready before accessing APIs
async function ensureOBRReady() {
    if (isOBRReady) return;
    return new Promise(resolve => {
        const check = setInterval(() => {
            if (isOBRReady) {
                clearInterval(check);
                resolve();
            }
        }, 100);
        // Safety timeout after 5 seconds
        setTimeout(() => {
            clearInterval(check);
            logger.warn("Timeout waiting for SDK");
            resolve();
        }, 5000);
    });
}

// Helper to get current player ID
async function getPlayerId() {
    if (!currentPlayerId) {
        currentPlayerId = await OBR.player.getId();
    }
    return currentPlayerId;
}

// Export for use in other modules
export { ensureOBRReady };

export async function getRoomId() {
    await ensureOBRReady();
    return OBR.room?.id || (typeof OBR.room?.getId === 'function' ? await OBR.room.getId() : 'unknown');
}

// Store definitions by room and page; runtime values are stored separately.
export async function saveStoredConfig(cfg, options) {
    try {
        await writeProject(await getRoomId(), cfg, options);
        logger.log('Configuration committed to IndexedDB');
        return true;
    } catch (error) {
        logger.error('Error saving to storage:', error);
        return false;
    }
}

export async function loadStoredConfig() {
    const config = await readProject(await getRoomId());
    return config ? normalizeConfig(config) : null;
}

// Restore only mutable values; defaults and computed expressions stay in config.
export async function restoreRuntimeState(config) {
    await flushPendingChanges();
    const migrated = await configureRuntimeStateStorage(config);
    const runtimeState = await loadAllRuntimeState();
    mergeRuntimeStateIntoConfig(config, runtimeState);
    return migrated;
}

// --------------------------------------
// CONFIG PAR DÉFAUT
// --------------------------------------
export const defaultConfig = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    global: {
        title: "Macro Hero",
        theme: "default",
        state: {},
        computed: {}
    },
    pages: []
};

// --------------------------------------
// LOAD CONFIG
// Loads the room-scoped IndexedDB project, then bundled defaults if none exists.
// MUST be called after OBR.onReady()
// --------------------------------------
export async function loadConfig() {
    try {
        // Ensure OBR is ready before accessing metadata
        await ensureOBRReady();
        
        const playerId = await getPlayerId();
        logger.log(`Loading for player: ${playerId}`);
        
        // Start with the project from room-scoped IndexedDB storage.
        // If not found, try to load the bundled JSON config shipped with the extension.
        // Fallback to the in-code `defaultConfig` if that fails.
        const storedConfig = await loadStoredConfig();
        let config;
        if (storedConfig) {
            config = deepClone(storedConfig);
        } else {
            // In Vite, public files are served at the root during dev and at build output root in production
            const tryPaths = [
                '/default',           // Primary path: public/default.json
                '/public/default',    // Fallback: explicit public path
            ];
            let packaged = null;
            
            for (const base of tryPaths) {
                try {
                    packaged = await loadConfigFile(base);
                    logger.log(`Loaded packaged config from ${base}`);
                    break;
                } catch (e) {
                    logger.debug(`Could not load config from ${base}: ${e.message}`);
                }
            }

            if (packaged) {
                config = deepClone(packaged);
                try {
                    await saveStoredConfig(config);
                    logger.log("Persisted packaged config to storage");
                } catch (e) {
                    logger.warn('Failed to persist packaged config to storage', e);
                }
            } else {
                logger.warn("Using built-in default config (packaged config not found)");
                config = deepClone(defaultConfig);
            }
        }

        config = normalizeConfig(config);
        const configMigrated = Boolean(config._migration?.migrated);

        // Load all runtime state once at startup (warms the cache for later use),
        // migrate legacy index-keyed state to stable page ids, then overlay it in memory.
        const runtimeStateMigrated = await restoreRuntimeState(config);

        if (runtimeStateMigrated) {
            config._migration.messages.push("Runtime state keys migrated to the current page and variable identifiers.");
            config._migration.migrated = true;
        }

        if (configMigrated || runtimeStateMigrated) {
            try {
                await saveStoredConfig(config);
                logger.log("Persisted migrated config to storage");
            } catch (e) {
                logger.warn('Failed to persist migrated config', e);
            }
        }
        
        return config;
    } catch (error) {
        logger.error('Error loading config:', error);
        throw error;
    }
}

// --------------------------------------
// SAVE CONFIG
// Saves room-scoped project definitions to IndexedDB.
// MUST be called after OBR.onReady()
// --------------------------------------
export async function saveConfig(cfg) {
    try {
        // Ensure OBR is ready before selecting the room.
        await ensureOBRReady();
        
        const playerId = await getPlayerId();
        logger.log(`Saving for player: ${playerId}`);
        
        // Save project definitions to IndexedDB (runtime values stay separate)
        if (!await saveStoredConfig(cfg)) throw new Error('Could not save the configuration to IndexedDB.');
        
        return true;
    } catch (error) {
        logger.error('Error saving config:', error);
        logger.error('Stack trace:', error.stack);
        throw error;
    }
}

// --------------------------------------
// OUVRIR LA MODALE DE CONFIGURATION
// Opens the config editor modal
// Flow: Modal edits config → sends broadcast → main app saves → main app re-renders
// --------------------------------------
export async function openConfigModal(onSaved) {
    logger.log("Opening config modal");
    // Listen for the result from the modal
    const unsubscribe = OBR.broadcast.onMessage("macrohero.config.result", async (event) => {
        logger.log("Received config update from modal");
        try {
            if (event.data?.updatedConfig) {
                logger.log("Persisting updated config");
                await saveConfig(event.data.updatedConfig);
                logger.log("Config persisted");
            } else if (event.data?.savedFromModal) {
                logger.log("Config already saved by modal");
            } else {
                logger.log("Closed without changes");
            }

            if (event.data?.updatedConfig || event.data?.savedFromModal) {
                if (typeof onSaved === 'function') {
                    await onSaved();
                } else {
                    await OBR.broadcast.sendMessage("macrohero.config.updated", { savedFromModal: true }, { destination: "LOCAL" });
                }
            }
        } finally {
            unsubscribe();
        }
    });
    
    // Register for cleanup
    registerBroadcastSub(unsubscribe);

    logger.log("Opening modal window");
    await OBR.modal.open({
        id: "macrohero.config",
        url: "/configModal.html",
        fullScreen: true
    });
}
