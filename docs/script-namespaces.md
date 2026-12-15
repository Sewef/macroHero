# Script namespaces

Scripts access player, scene and room helpers through `Player`, `Scene` and
`Room`. Token metadata and attachments are available through `Token`. The old
`playerMetadata`, `sceneMetadata`, `roomMetadata` and `tokenAttachments` objects
are no longer exposed. Studio completion documents the canonical methods.

All three metadata scopes provide:

```js
await Player.getMetadata();
await Player.getMetadataValue('com.example/stats');
await Player.setMetadataValue('com.example/stats', { hp: 12 });
await Player.updateMetadata({ 'com.example/turn': 1 });
await Player.mergeMetadataValue('com.example/stats', { armor: 15 });
await Player.deleteMetadataValue('com.example/turn');
```

Replace `Player` with `Scene` or `Room` to use the other scopes.
`onMetadataChange(metadataKey)` remains a synchronous descriptor for a page
event's Watch field in each namespace.

| Legacy module/method | Canonical API |
| --- | --- |
| `playerMetadata.getAllPlayerMetadata()` | `Player.getMetadata()` |
| `playerMetadata.getPlayerMetadata(key)` | `Player.getMetadataValue(key)` |
| `playerMetadata.getPlayerId/Name/Role()` | `Player.getId/Name/Role()` |
| `playerMetadata.hasPlayerPermission(permission)` | `Player.hasPermission(permission)` |
| `sceneMetadata.getSceneMetadata()` | `Scene.getMetadata()` |
| `sceneMetadata.getSceneMetadataValue(key)` | `Scene.getMetadataValue(key)` |
| `sceneMetadata.getSceneTokens()` | `Scene.getTokens()` |
| `sceneMetadata.getSceneItem(id)` | `Scene.getItem(id)` |
| `sceneMetadata.updateSceneItem(id, updates)` | `Scene.updateItem(id, updates)` |
| `sceneMetadata.onSceneMetadataChange(callback)` | `Scene.subscribeMetadataChanges(callback)` |
| `roomMetadata.getAllRoomMetadata()` | `Room.getMetadata()` |
| `roomMetadata.getRoomMetadata(key)` | `Room.getMetadataValue(key)` |
| `tokenAttachments.getTokenAttachments(id)` | `Token.getAttachments(id)` |
| `tokenAttachments.getTokenLabel(id)` | `Token.getLabel(id)` |
| `tokenAttachments.getConditionMarkers(id)` | `Token.getConditionMarkerAttachments(id)` |
| `tokenAttachments.getTrackers(id)` | `Token.getTrackerAttachments(id)` |
| `tokenAttachments.getTrackerValue(id, name)` | `Token.getTracker(id, name)` |
| `tokenAttachments.getAllTrackerValues(id)` | `Token.getTrackerValues(id)` |

Metadata setters, updates, merges and deletes use the common names above.
Attachment filters, grouping, `findAttachment`, `setAttachmentVisible` and
`setAttachmentsVisible` keep their method names under `Token`. Their optional
`allItems` argument is still accepted. `Token.getTracker` returns the complete
tracker entry; `Token.getTrackerValues` returns a dictionary of names to values.

`Scene.subscribeMetadataChanges` subscribes immediately and returns an unsubscribe
function. It is separate from the page-event descriptor `Scene.onMetadataChange`.
`Scene.getTokens` selects IMAGE items on the CHARACTER layer. Scene item reads and
updates use the SDK's `scene.items` API. `Scene.getId` preserves the old helper's
behavior: it returns the `id` property in scene metadata, when that property exists.

## MacroHero

`MacroHero` controls the sheet open in the current window. Changes are local to
this session: they do not modify or save the project, or affect other players.
Titles survive page navigation and value refreshes; opening/reloading the project
or applying a new configuration restores its configured titles.

```js
MacroHero.getPages();                       // [{ id: 'stats', title: 'Stats' }, ...]
MacroHero.getPage();                        // Active page ID, or null if no pages
await MacroHero.setPage('stats');           // Open a page by ID
MacroHero.setTitle('Xalithra — Combat');     // Header at the top of the sheet
MacroHero.getTitle();
MacroHero.setPageTitle('stats', 'Combat');   // Rename the tab, preserving its ID
MacroHero.getPageTitle('stats');
```

Use the setters in action/event scripts. `setPage` returns a promise resolving to
the selected ID once the page's visible variables finish resolving; the other
methods are synchronous. Calling `setPage` with the active ID does nothing.
Navigation preserves the usual page scroll positions and leaves `Page` bound to
the page where the current script started; use `Pages.pageId` for other scopes.
Getters return snapshots, not reactive variable bindings. `getPages()` returns
fresh objects that can be inspected without modifying the project.

Unknown IDs, non-string titles and calls without an active sheet throw errors.
An empty title is valid. In a sheet with no pages, `getPages()` returns `[]` and
the header title can still be changed. The helpers also control the independent
runtime in the expanded Studio preview.

## Math

`Math` is **mathjs only** in expressions, commands, display bindings and tooltips.
It has no native-JavaScript fallbacks. Application code outside scripts continues
to use JavaScript's own Math object.

```js
Math.round(-1.5);          // -2, using mathjs rounding
Math.round(1.2345, 2);     // 1.23
Math.sum([1, 2, 3]);       // 6
Math.random(1, 10);
Math.pi;
```

Math functions and constants are no longer injected as globals: use
`Math.round(...)`, `Math.min(...)`, `Math.random(...)`, `Math.sum(...)`, etc.
Locally declared functions or explicitly destructured methods remain ordinary
JavaScript and are not rewritten.

## Migration

The shared JavaScript migration handles both pre-v3 imports and existing v3
definitions. It rewrites computed expressions, UI commands, event scripts and
`${...}` display bindings. Static property access, function references and the
old prefixed global helper names are supported. It preserves comments, literal
data and lexical bindings; it reports references that cannot be changed safely.

Bare mathjs names are prefixed with `Math`. Existing `Math.PI`, `Math.E` and
`Math.trunc` references become `Math.pi`, `Math.e` and `Math.fix`. Native Math
members absent from mathjs, such as `Math.imul`, are reported for manual updating.
Calls already written as `Math.round` now use mathjs semantics as well.

Migration is idempotent and uses the existing load/save/import/export paths.
Saved runtime state is retained. Dynamic API access and scripts stored as arbitrary
data strings cannot always be migrated automatically; no legacy runtime aliases
are retained. See [Token metadata](token-metadata.md) for metadata-entry methods
and their previous names.
