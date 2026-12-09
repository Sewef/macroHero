import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { DATABASE_NAME, roomDatabaseName, closeDatabase, readProject, writeProject, readRuntimeState, writeRuntimeStateChanges, mutateRuntimeState } from '../src/persistence.js';

const legacy = new Map();
globalThis.localStorage = { getItem: key => legacy.get(key) ?? null };
beforeEach(async () => {
  await closeDatabase();
  for (const name of [DATABASE_NAME, roomDatabaseName('room'), roomDatabaseName('other')]) {
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
  legacy.clear();
});
after(closeDatabase);

const config = () => ({ schemaVersion: 3, global: { title: 'Project', state: { count: 1 } }, pages: [
  { id: 'first', label: 'First', state: { count: 2 }, layout: [] },
  { id: 'second', label: 'Second', state: {}, layout: [] },
] });

async function records(name) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(roomDatabaseName('room'));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

test('rooms use separate databases and import localStorage instead of the old IndexedDB', async () => {
  const oldDatabase = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'roomId' });
      request.result.createObjectStore('pages', { keyPath: ['roomId', 'id'] }).createIndex('roomId', 'roomId');
      request.result.createObjectStore('state', { keyPath: ['roomId', 'scope', 'name'] }).createIndex('roomId', 'roomId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const raw = config();
  const { pages, ...definition } = raw;
  await new Promise((resolve, reject) => {
    const tx = oldDatabase.transaction(['projects', 'pages', 'state'], 'readwrite');
    tx.objectStore('projects').put({ roomId: 'room', definition, pageIds: pages.map(page => page.id), configImported: true, stateImported: true });
    for (const page of pages) tx.objectStore('pages').put({ roomId: 'room', id: page.id, definition: page });
    tx.objectStore('state').put({ roomId: 'room', scope: 'first', name: 'count', value: 42 });
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  oldDatabase.close();

  raw.global.title = 'Local storage project';
  legacy.set('com.sewef.macrohero/fullConfig/room', JSON.stringify(raw));
  legacy.set('macroHero_evaluatedVariables_room', JSON.stringify({ first: { count: 3 } }));
  assert.equal((await readProject('room')).global.title, 'Local storage project');
  assert.deepEqual(await readRuntimeState('room'), { first: { count: 3 } });
  await writeRuntimeStateChanges('other', { first: { count: 7 } });
  const names = (await indexedDB.databases()).map(database => database.name);
  assert.ok(names.includes('macrohero/room/room'));
  assert.ok(names.includes('macrohero/room/other'));
  assert.ok(!names.includes(DATABASE_NAME));
  assert.equal((await records('pages'))[0].roomId, undefined);
  assert.equal((await records('state'))[0].roomId, undefined);
  await mutateRuntimeState('room', state => { delete state.first; return true; });
  await closeDatabase();
  assert.deepEqual(await readRuntimeState('room'), {});
  assert.deepEqual(await readRuntimeState('other'), { first: { count: 7 } });
});

test('projects migrate once, keep legacy backups, preserve page order and store definitions separately', async () => {
  const raw = config();
  raw.pages[0]._resolved = { count: 999 };
  legacy.set('com.sewef.macrohero/fullConfig/room', JSON.stringify(raw));
  const loaded = await readProject('room');
  assert.deepEqual(loaded.pages.map(page => page.id), ['first', 'second']);
  assert.equal(loaded.pages[0]._resolved, undefined);
  assert.equal((await records('projects'))[0].definition.pages, undefined);
  assert.equal((await records('pages')).length, 2);
  raw.global.title = 'Obsolete backup';
  legacy.set('com.sewef.macrohero/fullConfig/room', JSON.stringify(raw));
  assert.equal((await readProject('room')).global.title, 'Project');
  loaded.pages.reverse();
  await writeProject('room', loaded);
  assert.deepEqual((await readProject('room')).pages.map(page => page.id), ['second', 'first']);
  loaded.pages.pop();
  await writeProject('room', loaded);
  assert.deepEqual((await records('pages')).map(page => page.id), ['second']);
  assert.equal(JSON.parse(legacy.get('com.sewef.macrohero/fullConfig/room')).global.title, 'Obsolete backup');
});

test('state migrates once and incremental writes preserve unrelated variables and rooms', async () => {
  legacy.set('macroHero_evaluatedVariables_room', JSON.stringify({ first: { count: 3, flag: false, nil: null, empty: '' } }));
  assert.deepEqual(await readRuntimeState('room'), { first: { count: 3, flag: false, nil: null, empty: '' } });
  await Promise.all([
    writeRuntimeStateChanges('room', { first: { count: 4 } }),
    writeRuntimeStateChanges('room', { second: { inventory: { items: ['sword'] }, missing: undefined } }),
    writeRuntimeStateChanges('other', { first: { count: 90 } }),
  ]);
  assert.deepEqual(await readRuntimeState('room'), {
    first: { count: 4, flag: false, nil: null, empty: '' }, second: { inventory: { items: ['sword'] }, missing: undefined },
  });
  assert.deepEqual(await readRuntimeState('other'), { first: { count: 90 } });
  await mutateRuntimeState('room', state => { for (const scope of Object.keys(state)) delete state[scope]; return true; });
  assert.deepEqual(await readRuntimeState('room'), {});
  assert.deepEqual(await readRuntimeState('other'), { first: { count: 90 } });
  assert.equal(JSON.parse(legacy.get('macroHero_evaluatedVariables_room')).first.count, 3);
});

test('a project transaction abort leaves every previous page intact', async () => {
  const raw = config();
  await writeProject('room', raw);
  raw.global.title = 'Unsaved';
  raw.pages[0].label = 'Unsaved';
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, ...args) {
    if (this.name === 'pages' && value.id === 'second') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
    return put.call(this, value, ...args);
  };
  try { await assert.rejects(writeProject('room', raw), /quota/); }
  finally { IDBObjectStore.prototype.put = put; }
  const saved = await readProject('room');
  assert.equal(saved.global.title, 'Project');
  assert.equal(saved.pages[0].label, 'First');
  assert.equal(saved.pages.length, 2);
});

test('page state renames roll back when the project save fails', async () => {
  const raw = config();
  await writeProject('room', raw);
  await writeRuntimeStateChanges('room', { first: { count: 42 } });
  raw.pages[0].id = 'renamed';
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, ...args) {
    if (this.name === 'pages' && value.id === 'renamed') throw new DOMException('Simulated quota failure', 'QuotaExceededError');
    return put.call(this, value, ...args);
  };
  try { await assert.rejects(writeProject('room', raw, { pageIdRenames: { first: 'renamed' } }), /quota/); }
  finally { IDBObjectStore.prototype.put = put; }
  assert.deepEqual(await readRuntimeState('room'), { first: { count: 42 } });
  assert.equal((await readProject('room')).pages[0].id, 'first');
});

test('maintenance transforms the current state without overwriting concurrent fields', async () => {
  await writeRuntimeStateChanges('room', { first: { count: 1 }, second: { value: 2 } });
  await Promise.all([
    writeRuntimeStateChanges('room', { second: { added: 3 } }),
    mutateRuntimeState('room', state => { state.renamed = state.first; delete state.first; return true; }),
    writeRuntimeStateChanges('room', { second: { value: 4 } }),
  ]);
  assert.deepEqual(await readRuntimeState('room'), { renamed: { count: 1 }, second: { value: 4, added: 3 } });
});

test('corrupt legacy data aborts migration and can be retried after correction', async () => {
  legacy.set('com.sewef.macrohero/fullConfig/room', '{broken');
  await assert.rejects(readProject('room'), SyntaxError);
  legacy.set('com.sewef.macrohero/fullConfig/room', JSON.stringify(config()));
  assert.equal((await readProject('room')).global.title, 'Project');
});
