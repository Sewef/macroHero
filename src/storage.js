/** Runtime state cache with incremental, transactional IndexedDB persistence. */
import { getRoomId } from './config.js';
import { createDebugLogger } from './debugMode.js';
import { GLOBAL_STATE_ID } from './configSchema.js';
import { isComputed } from './variableScope.js';
import { readRuntimeState, writeRuntimeStateChanges, mutateRuntimeState } from './persistence.js';

const logger = createDebugLogger('storage');
let runtimeStateCache = {};
let loaded = false;
let pageIndexToId = new Map();
let stateNamesByScope = null;
let pendingChanges = {};
let saving = null;

export async function loadAllRuntimeState() {
  await flushPendingChanges();
  runtimeStateCache = await readRuntimeState(await getRoomId());
  loaded = true;
  return runtimeStateCache;
}

export async function configureRuntimeStateStorage(config) {
  await flushPendingChanges();
  pageIndexToId = new Map((config?.pages || []).map((page, index) => [index, page.id || String(index)]));
  stateNamesByScope = new Map([
    [GLOBAL_STATE_ID, config?.global],
    ...(config?.pages || []).map(page => [page.id, page]),
  ].map(([scopeId, scope]) => [scopeId, new Set(Object.keys(scope?.state || {}).filter(name => !isComputed(scope, name)))]));

  const { state, changed } = await mutateRuntimeState(await getRoomId(), state => {
    let migrated = false;
    for (const [previous, next] of Object.entries(config?._migration?.pageIdRenames || {})) {
      if (!state[previous]) continue;
      state[next] = { ...(state[next] || {}), ...state[previous] };
      delete state[previous];
      migrated = true;
    }
    for (const [previous, values] of Object.entries({ ...state })) {
      if (!/^\d+$/.test(previous)) continue;
      const next = pageIndexToId.get(Number(previous));
      if (!next) continue;
      state[next] = { ...(state[next] || {}), ...values };
      delete state[previous];
      migrated = true;
    }
    const renames = config?._migration?.variableRenames;
    if (renames) {
      migrated = renameVariables(state[GLOBAL_STATE_ID], renames.global) || migrated;
      for (const [scopeId, names] of Object.entries(renames.pages || {})) {
        migrated = renameVariables(state[scopeId], names) || migrated;
      }
    }
    for (const [scopeId, values] of Object.entries(state)) {
      const names = stateNamesByScope.get(scopeId);
      if (!names) { delete state[scopeId]; migrated = true; continue; }
      for (const name of Object.keys(values)) {
        if (names.has(name)) continue;
        delete values[name];
        migrated = true;
      }
    }
    return migrated;
  });
  runtimeStateCache = state;
  loaded = true;
  return changed;
}

function renameVariables(values, renames = {}) {
  if (!values) return false;
  let changed = false;
  for (const [previous, next] of Object.entries(renames || {})) {
    if (!Object.hasOwn(values, previous)) continue;
    if (!Object.hasOwn(values, next)) values[next] = values[previous];
    delete values[previous];
    changed = true;
  }
  return changed;
}

function scopeKey(pageRef) {
  return typeof pageRef === 'number' ? (pageIndexToId.get(pageRef) || String(pageRef)) : String(pageRef);
}

export async function loadRuntimeStateForPage(pageRef) {
  if (!loaded) await loadAllRuntimeState();
  return runtimeStateCache[scopeKey(pageRef)] || {};
}

export function getRuntimeStateValue(pageRef, name) {
  return runtimeStateCache[scopeKey(pageRef)]?.[name];
}

export async function updateRuntimeState(pageRef, name, value) {
  const scope = scopeKey(pageRef);
  if (!stateNamesByScope?.get(scope)?.has(name)) throw new Error(`State not declared: ${scope}.${name}`);
  const snapshot = structuredClone(value);
  (runtimeStateCache[scope] ||= {})[name] = snapshot;
  (pendingChanges[scope] ||= {})[name] = snapshot;
  // Start immediately and await the commit. There is no unload-time debounce gap.
  // Updates received together or during an active write share the save queue.
  await flushPendingChanges();
}

export async function flushPendingChanges() {
  if (saving) {
    await saving;
    return flushPendingChanges();
  }
  if (!Object.keys(pendingChanges).length) return;
  const task = (async () => {
    const roomId = await getRoomId();
    while (Object.keys(pendingChanges).length) {
      const changes = pendingChanges;
      pendingChanges = {};
      try {
        await writeRuntimeStateChanges(roomId, changes);
      } catch (error) {
        // Newer queued values win when a failed transaction is retried.
        for (const [scope, values] of Object.entries(changes)) {
          pendingChanges[scope] = { ...values, ...(pendingChanges[scope] || {}) };
        }
        throw error;
      }
    }
  })();
  saving = task;
  try { await task; }
  finally { if (saving === task) saving = null; }
  if (Object.keys(pendingChanges).length) await flushPendingChanges();
}

export async function renameRuntimeStatePageScope(previousId, nextId) {
  if (!previousId || !nextId || previousId === nextId) return false;
  await flushPendingChanges();
  const { state, changed } = await mutateRuntimeState(await getRoomId(), state => {
    if (!state[previousId]) return false;
    state[nextId] = { ...(state[nextId] || {}), ...state[previousId] };
    delete state[previousId];
    return true;
  });
  runtimeStateCache = state;
  loaded = true;
  if (stateNamesByScope?.has(previousId)) {
    stateNamesByScope.set(nextId, stateNamesByScope.get(previousId));
    stateNamesByScope.delete(previousId);
  }
  for (const [index, id] of pageIndexToId) if (id === previousId) pageIndexToId.set(index, nextId);
  return changed;
}

export async function clearAllRuntimeState() {
  await flushPendingChanges();
  await mutateRuntimeState(await getRoomId(), state => {
    for (const scope of Object.keys(state)) delete state[scope];
    return true;
  });
  runtimeStateCache = {};
  loaded = true;
  logger.log('Runtime state cleared from IndexedDB');
}

export function getStorageStats() {
  return {
    backend: 'indexeddb',
    totalVariables: Object.values(runtimeStateCache).reduce((sum, values) => sum + Object.keys(values).length, 0),
    pageCount: Object.keys(runtimeStateCache).length,
    pendingChanges: Object.values(pendingChanges).reduce((sum, values) => sum + Object.keys(values).length, 0),
    isSaving: saving !== null,
  };
}
