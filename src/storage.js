/**
 * Centralized Storage Manager
 * Handles all localStorage operations with batching and debouncing
 * Ensures a single source of truth for persisted data
 */

import OBR from "@owlbear-rodeo/sdk";
import { ensureOBRReady } from "./config.js";
import { createDebugLogger } from "./debugMode.js";
import { GLOBAL_STATE_ID } from "./configSchema.js";
import { isComputed } from "./variableScope.js";

// Debug mode constants
const logger = createDebugLogger("storage");

// Cache for room ID to avoid repeated lookups
let roomIdCache = null;

// In-memory cache for runtime state (maps pageId -> varName -> value)
let runtimeStateCache = {};
let pageIndexToId = new Map();
let stateNamesByScope = null;

// Batching system - accumulate changes before writing
let pendingChanges = {};
let storageDirty = false;
let saveBatchTimer = null;
const BATCH_DEBOUNCE_MS = 150; // Wait 150ms to batch multiple changes

/**
 * Get room-scoped key for storing runtime state
 */
async function getRoomScopedStateKey() {
  if (!roomIdCache) {
    await ensureOBRReady();
    const roomId = (window.OBR && OBR.room && OBR.room.id)
      ? OBR.room.id
      : (OBR.room && typeof OBR.room.getId === 'function' 
        ? await OBR.room.getId() 
        : 'unknown');
    // Keep the existing disk key so saved state survives the engine cleanup.
    roomIdCache = `macroHero_evaluatedVariables_${roomId}`;
  }
  return roomIdCache;
}

/**
 * Load all runtime state from localStorage (with caching)
 * Called once at startup to prime the cache
 */
export async function loadAllRuntimeState() {
  const key = await getRoomScopedStateKey();
  try {
    const json = localStorage.getItem(key);
    const parsed = json ? JSON.parse(json) : {};
    runtimeStateCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    logger.log("Runtime state loaded from localStorage");
    return runtimeStateCache;
  } catch (error) {
    logger.error('Error loading runtime state:', error);
    runtimeStateCache = {};
    return runtimeStateCache;
  }
}

/**
 * Configure page id lookup and migrate legacy page-indexed runtime state.
 * @param {Object} config - Normalized app config
 * @returns {Promise<boolean>} True when legacy state was migrated
 */
export async function configureRuntimeStateStorage(config) {
  pageIndexToId = new Map();
  (config?.pages || []).forEach((page, index) => {
    pageIndexToId.set(index, page?.id || String(index));
  });

  if (!Object.keys(runtimeStateCache).length) {
    await loadAllRuntimeState();
  }

  let migrated = false;
  for (const [previousId, nextId] of Object.entries(config?._migration?.pageIdRenames || {})) {
    if (!runtimeStateCache[previousId]) continue;
    runtimeStateCache[nextId] = {
      ...(runtimeStateCache[nextId] || {}),
      ...runtimeStateCache[previousId],
    };
    delete runtimeStateCache[previousId];
    migrated = true;
  }
  for (const [legacyKey, values] of Object.entries({ ...runtimeStateCache })) {
    if (!/^\d+$/.test(legacyKey)) continue;

    const pageId = pageIndexToId.get(Number(legacyKey));
    if (!pageId) continue;

    runtimeStateCache[pageId] = {
      ...(runtimeStateCache[pageId] || {}),
      ...(values || {}),
    };
    delete runtimeStateCache[legacyKey];
    migrated = true;
  }

  const variableRenames = config?._migration?.variableRenames;
  if (variableRenames) {
    migrated = migrateRuntimeVariableNames(GLOBAL_STATE_ID, variableRenames.global) || migrated;
    for (const [pageId, renames] of Object.entries(variableRenames.pages || {})) {
      migrated = migrateRuntimeVariableNames(pageId, renames) || migrated;
    }
  }

  stateNamesByScope = new Map([
    [GLOBAL_STATE_ID, config?.global],
    ...(config?.pages || []).map(page => [page.id, page]),
  ].map(([key, scope]) => [
    key, new Set(Object.keys(scope?.state || {}).filter(name => !isComputed(scope, name))),
  ]));

  // Old caches could contain calculated values or removed declarations.
  // Only declared mutable state belongs in persistent runtime storage.
  for (const [scopeKey, values] of Object.entries(runtimeStateCache)) {
    const names = stateNamesByScope.get(scopeKey);
    if (!names || !values || typeof values !== 'object') {
      delete runtimeStateCache[scopeKey];
      migrated = true;
      continue;
    }
    for (const name of Object.keys(values)) {
      if (names.has(name)) continue;
      delete values[name];
      migrated = true;
    }
  }

  if (migrated) {
    pendingChanges = { ...runtimeStateCache };
    storageDirty = true;
    await flushPendingChanges();
    logger.log("Migrated runtime state from page indexes to page ids");
  }

  return migrated;
}

function migrateRuntimeVariableNames(scopeKey, renames = {}) {
  const values = runtimeStateCache[scopeKey];
  if (!values || typeof values !== "object") return false;
  let migrated = false;
  for (const [previousName, nextName] of Object.entries(renames || {})) {
    if (!Object.prototype.hasOwnProperty.call(values, previousName)) continue;
    if (!Object.prototype.hasOwnProperty.call(values, nextName)) {
      values[nextName] = values[previousName];
    }
    delete values[previousName];
    migrated = true;
  }
  return migrated;
}

function resolveStateScopeKey(pageRef) {
  if (typeof pageRef === "number") {
    return pageIndexToId.get(pageRef) || String(pageRef);
  }
  return String(pageRef);
}

/**
 * Load runtime state for a specific page
 */
export async function loadRuntimeStateForPage(pageRef) {
  // Ensure cache is primed
  if (!Object.keys(runtimeStateCache).length) {
    await loadAllRuntimeState();
  }
  return runtimeStateCache[resolveStateScopeKey(pageRef)] || {};
}

/**
 * Get runtime state directly from cache
 */
export function getRuntimeStateValue(pageRef, varName) {
  return runtimeStateCache[resolveStateScopeKey(pageRef)]?.[varName];
}

/**
 * Update a variable and queue it for saving
 * This batches multiple updates into a single localStorage write
 */
export async function updateRuntimeState(pageRef, varName, value) {
  const scopeKey = resolveStateScopeKey(pageRef);
  if (!stateNamesByScope?.get(scopeKey)?.has(varName)) {
    throw new Error(`State not declared: ${scopeKey}.${varName}`);
  }

  // Update in-memory cache immediately
  if (!runtimeStateCache[scopeKey]) {
    runtimeStateCache[scopeKey] = {};
  }
  runtimeStateCache[scopeKey][varName] = value;
  
  // Track the change for batching
  if (!pendingChanges[scopeKey]) {
    pendingChanges[scopeKey] = {};
  }
  pendingChanges[scopeKey][varName] = value;
  storageDirty = true;
  
  // Schedule a batched write
  await scheduleBatchSave();
  
  logger.log(`State queued: ${scopeKey}.${varName}`);
}

export async function renameRuntimeStatePageScope(previousId, nextId) {
  if (!previousId || !nextId || previousId === nextId) return false;
  if (!Object.keys(runtimeStateCache).length) await loadAllRuntimeState();
  if (!runtimeStateCache[previousId]) return false;
  runtimeStateCache[nextId] = {
    ...(runtimeStateCache[nextId] || {}),
    ...runtimeStateCache[previousId],
  };
  delete runtimeStateCache[previousId];
  if (stateNamesByScope?.has(previousId)) {
    stateNamesByScope.set(nextId, stateNamesByScope.get(previousId));
    stateNamesByScope.delete(previousId);
  }
  for (const [index, pageId] of pageIndexToId) {
    if (pageId === previousId) pageIndexToId.set(index, nextId);
  }
  pendingChanges = { ...runtimeStateCache };
  storageDirty = true;
  await flushPendingChanges();
  logger.log(`Runtime state scope renamed: ${previousId} -> ${nextId}`);
  return true;
}

/**
 * Schedule a batched save operation
 * Multiple variable updates get coalesced into a single localStorage write
 */
async function scheduleBatchSave() {
  // Clear existing timer if any
  if (saveBatchTimer) {
    clearTimeout(saveBatchTimer);
  }
  
  // Schedule new timer
  saveBatchTimer = setTimeout(async () => {
    if (!storageDirty) {
      return;
    }
    
    try {
      const key = await getRoomScopedStateKey();
      const json = JSON.stringify(runtimeStateCache);
      localStorage.setItem(key, json);
      const sizeKB = (new Blob([json]).size / 1024).toFixed(2);
      logger.log(`Batch saved runtime state (${sizeKB}KB)`);
      
      // Clear pending changes after successful save
      pendingChanges = {};
      storageDirty = false;
    } catch (error) {
      logger.error('Error during batch save:', error);
      // Keep pending changes for retry
    }
    
    saveBatchTimer = null;
  }, BATCH_DEBOUNCE_MS);
}

/**
 * Force immediate save of all pending changes
 * Called when page is unloading or config is being saved
 */
export async function flushPendingChanges() {
  if (saveBatchTimer) {
    clearTimeout(saveBatchTimer);
    saveBatchTimer = null;
  }
  
  if (!storageDirty) {
    logger.log("No pending changes to flush");
    return;
  }
  
  try {
    const key = await getRoomScopedStateKey();
    const json = JSON.stringify(runtimeStateCache);
    localStorage.setItem(key, json);
    const sizeKB = (new Blob([json]).size / 1024).toFixed(2);
    logger.log(`Flushed runtime state (${sizeKB}KB)`);
    pendingChanges = {};
    storageDirty = false;
  } catch (error) {
    logger.error('Error flushing changes:', error);
  }
}

/**
 * Clear all persisted state (resets to defaults)
 */
export async function clearAllRuntimeState() {
  runtimeStateCache = {};
  pendingChanges = {};
  storageDirty = false;
  if (saveBatchTimer) clearTimeout(saveBatchTimer);
  saveBatchTimer = null;
  
  try {
    const key = await getRoomScopedStateKey();
    localStorage.removeItem(key);
    logger.log("All runtime state cleared");
  } catch (error) {
    logger.error('Error clearing variables:', error);
  }
}

/**
 * Get cache statistics for debugging
 */
export function getStorageStats() {
  const totalVars = Object.values(runtimeStateCache).reduce((sum, page) => sum + Object.keys(page).length, 0);
  const pendingCount = Object.values(pendingChanges).reduce((sum, page) => sum + Object.keys(page).length, 0);
  
  return {
    totalVariables: totalVars,
    pageCount: Object.keys(runtimeStateCache).length,
    pendingChanges: pendingCount,
    isSaving: saveBatchTimer !== null
  };
}

