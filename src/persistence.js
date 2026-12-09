import { normalizeConfig, prepareConfigForSave } from './configSchema.js';

export const DATABASE_NAME = 'macrohero';
const DATABASE_VERSION = 1;
const connections = new Map();
const PROJECT_ID = 'project';
let oldDatabaseRemoval;

export function roomDatabaseName(roomId) {
  return `${DATABASE_NAME}/room/${encodeURIComponent(roomId)}`;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function removeOldDatabase() {
  if (!oldDatabaseRemoval) {
    oldDatabaseRemoval = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) throw new Error('IndexedDB is unavailable in this browser.');
      const request = indexedDB.deleteDatabase(DATABASE_NAME);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close other MacroHero windows to finish updating local storage.'));
    });
    oldDatabaseRemoval.catch(() => { oldDatabaseRemoval = undefined; });
  }
  return oldDatabaseRemoval;
}

async function openDatabase(roomId) {
  await removeOldDatabase();
  if (!connections.has(roomId)) {
    const connection = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) throw new Error('IndexedDB is unavailable in this browser.');
      const request = indexedDB.open(roomDatabaseName(roomId), DATABASE_VERSION);
      let blocked = false;
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('pages', { keyPath: 'id' });
        db.createObjectStore('state', { keyPath: ['scope', 'name'] });
      };
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Close other MacroHero windows to finish updating local storage.'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => { db.close(); if (connections.get(roomId) === connection) connections.delete(roomId); };
        db.onclose = () => { if (connections.get(roomId) === connection) connections.delete(roomId); };
        resolve(db);
      };
    });
    connections.set(roomId, connection);
    connection.catch(() => { if (connections.get(roomId) === connection) connections.delete(roomId); });
  }
  return connections.get(roomId);
}

export async function closeDatabase() {
  const pending = [...connections.values()];
  connections.clear();
  for (const connection of pending) (await connection).close();
}

// Operations only await IndexedDB requests inside a transaction, never network/SDK work.
// A write resolves after transaction completion, rather than after its last put().
async function transact(roomId, stores, mode, operation) {
  const db = await openDatabase(roomId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error('Local storage transaction aborted.'));
    Promise.resolve().then(() => operation(tx)).then(value => { result = value; }, error => {
      failure = error;
      try { tx.abort(); } catch { reject(error); }
    });
  });
}

function readLegacy(key) {
  const raw = globalThis.localStorage?.getItem(key);
  return raw ? JSON.parse(raw) : null;
}

async function putProject(tx, config, metadata) {
  const { pages, ...definition } = config;
  const pageIds = pages.map(page => page.id);
  const store = tx.objectStore('pages');
  for (const id of metadata.pageIds || []) if (!pageIds.includes(id)) store.delete(id);
  for (const page of pages) store.put({ id: page.id, definition: page });
  tx.objectStore('projects').put({ ...metadata, id: PROJECT_ID, definition, pageIds, configImported: true });
}

export async function readProject(roomId) {
  return transact(roomId, ['projects', 'pages'], 'readwrite', async tx => {
    const projects = tx.objectStore('projects');
    let metadata = await requestResult(projects.get(PROJECT_ID)) || { id: PROJECT_ID };
    if (!metadata.configImported) {
      const legacy = readLegacy(`com.sewef.macrohero/fullConfig/${roomId}`);
      if (legacy) {
        const normalized = normalizeConfig(legacy);
        const config = prepareConfigForSave(normalized);
        await putProject(tx, config, { ...metadata, importMigration: normalized._migration });
        return { ...config, _migration: normalized._migration };
      }
      metadata = { ...metadata, configImported: true };
      projects.put(metadata);
    }
    if (!metadata.definition) return null;
    const pages = await Promise.all((metadata.pageIds || []).map(id => requestResult(tx.objectStore('pages').get(id))));
    if (pages.some(page => !page)) throw new Error('The saved project is missing a page.');
    return { ...metadata.definition, pages: pages.map(page => page.definition),
      ...(metadata.importMigration ? { _migration: metadata.importMigration } : {}) };
  });
}

export async function writeProject(roomId, raw, { pageIdRenames = {} } = {}) {
  const config = prepareConfigForSave(raw);
  const renames = Object.entries(pageIdRenames).filter(([previous, next]) => previous !== next);
  return transact(roomId, renames.length ? ['projects', 'pages', 'state'] : ['projects', 'pages'], 'readwrite', async tx => {
    if (renames.length) {
      const records = await readStateInTransaction(tx, roomId);
      const state = groupState(records);
      const store = tx.objectStore('state');
      for (const [previous] of renames) {
        for (const name of Object.keys(state[previous] || {})) store.delete([previous, name]);
      }
      for (const [previous, next] of renames) {
        for (const [name, value] of Object.entries(state[previous] || {})) store.put({ scope: next, name, value });
      }
    }
    const { importMigration, ...metadata } = await requestResult(tx.objectStore('projects').get(PROJECT_ID)) || { id: PROJECT_ID };
    await putProject(tx, config, metadata);
  });
}

function stateRecords(state) {
  return Object.entries(state).flatMap(([scope, values]) => Object.entries(values).map(([name, value]) => ({ scope, name, value })));
}

function groupState(records) {
  const scopes = new Map();
  for (const { scope, name, value } of records) {
    if (!scopes.has(scope)) scopes.set(scope, []);
    scopes.get(scope).push([name, value]);
  }
  return Object.fromEntries([...scopes].map(([scope, values]) => [scope, Object.fromEntries(values)]));
}

async function ensureStateImported(tx, roomId) {
  const projects = tx.objectStore('projects');
  const state = tx.objectStore('state');
  const metadata = await requestResult(projects.get(PROJECT_ID)) || { id: PROJECT_ID };
  if (!metadata.stateImported) {
    const legacy = readLegacy(`macroHero_evaluatedVariables_${roomId}`);
    if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
      for (const [scope, values] of Object.entries(legacy)) {
        if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
        for (const [name, value] of Object.entries(values)) state.put({ scope, name, value });
      }
    }
    projects.put({ ...metadata, stateImported: true });
  }
}

async function readStateInTransaction(tx, roomId) {
  await ensureStateImported(tx, roomId);
  return requestResult(tx.objectStore('state').getAll());
}

export async function readRuntimeState(roomId) {
  return transact(roomId, ['projects', 'state'], 'readwrite', async tx => groupState(await readStateInTransaction(tx, roomId)));
}

export async function writeRuntimeStateChanges(roomId, changes) {
  // Clone before waiting on a connection or another transaction.
  const records = stateRecords(structuredClone(changes));
  return transact(roomId, ['projects', 'state'], 'readwrite', async tx => {
    await ensureStateImported(tx, roomId);
    for (const record of records) tx.objectStore('state').put(record);
  });
}

// Renaming/pruning/resetting uses a fresh snapshot in the same write transaction.
// Other frames cannot insert a newer value between the read and its replacement.
export async function mutateRuntimeState(roomId, transform) {
  return transact(roomId, ['projects', 'state'], 'readwrite', async tx => {
    const records = await readStateInTransaction(tx, roomId);
    const state = groupState(records);
    const changed = transform(state);
    if (changed) {
      const store = tx.objectStore('state');
      for (const record of records) store.delete([record.scope, record.name]);
      for (const record of stateRecords(state)) store.put(record);
    }
    return { state, changed };
  });
}
