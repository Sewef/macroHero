# IndexedDB persistence

The application and Studio use one browser IndexedDB database per room, named
`macrohero/room/<encoded-roomId>` (schema version 1). Open DevTools → Application
→ IndexedDB to inspect each room's database. No server or account migration is
involved.

| Store | Key | Contents |
| --- | --- | --- |
| `projects` | `id` (`project`) | Global/project settings, ordered page IDs and import markers |
| `pages` | `id` | One page definition per record |
| `state` | `[scope, name]` | One mutable value per record; global scope is `__global` |

JSON remains the import/export format. `loadStoredConfig` assembles the stored
project; `saveStoredConfig` saves its definitions and page order in one transaction.
Runtime caches and resolved computed values do not belong in the project records.

State changes update the in-memory cache immediately and write only the changed
records. The save queue coalesces concurrent edits and waits for transaction
completion. New edits arriving during a save are flushed afterward; failed writes
remain queued for retry, with the newest value taking precedence. Actions surface
write failures instead of reporting a successful save.

Studio page ID changes are staged until Save, when the project and renamed state
are committed together in one transaction. Cancelling leaves persisted state
unchanged. Pruning removed declarations and resetting state also read the current
database and apply their changes inside a single transaction. This preserves
unrelated state written by another window. Open windows still keep their own
in-memory caches; this backend does not add live UI synchronization between them.

## Migration and trying the prototype

The former shared `macrohero` IndexedDB database is deleted on startup, without
importing its contents. Changes stored only in that database are lost. Close old
MacroHero windows if they block its deletion.

The first read of a room imports these localStorage keys automatically:

- `com.sewef.macrohero/fullConfig/<roomId>` for the project.
- `macroHero_evaluatedVariables_<roomId>` for runtime state.

These localStorage snapshots may be older than the deleted IndexedDB data.
Existing schema migrations still rename page/variable identifiers and remove
computed or undeclared values from runtime storage. Import markers are committed
in the same transaction as the imported records. Legacy keys remain as snapshots
for this trial and receive no further writes. A later reset of state does not
re-import the snapshot. Deleting the entire database also deletes those markers,
so the old snapshots would be imported again on the next launch of that room.

To inspect an example, open a project, increment a counter, then inspect `state`:
only that variable changes, while `projects` and `pages` retain their definitions.
Reloading the extension restores the committed state. Saving from Studio updates
the same database before its usual Owlbear broadcast and modal close.

Google Sheets credentials, debug preferences, Studio panel widths and the explicit
`Local` integration retain their existing synchronous localStorage APIs.
IndexedDB is required for project/state persistence: unavailable or failed reads
show an error rather than silently replacing saved data with defaults. The data
remains local to the browser profile and extension origin; IndexedDB is not cloud
storage or a room-wide shared backend.

## Verification

`npm test` exercises the repository using `fake-indexeddb`, including migration,
transaction rollback, room separation, concurrent updates and retry handling.
`npm run test:browser` uses Chromium's native IndexedDB for reloads, writes from
two windows, Studio saves and unavailable-storage errors, alongside the renderer
regression suite. These tests do not exercise a live Owlbear room.
