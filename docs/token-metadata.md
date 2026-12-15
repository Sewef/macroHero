# Token metadata

For `Player`, `Scene`, `Room`, token attachments and `Math`, see
[Script namespaces](script-namespaces.md).

Scripts access token metadata through the existing `Token` namespace. Reads and
writes are asynchronous; `Token.onMetadataChange` returns a synchronous observer
descriptor for a page event's Watch field.

```js
const metadata = await Token.getMetadata(Page.token);
const stats = await Token.getMetadataValue(Page.token, 'com.example/stats');
await Token.setMetadataValue(Page.token, 'com.example/stats', { hp: 12 });
await Token.mergeMetadataValue(Page.token, 'com.example/stats', { armor: 15 });
await Token.setMetadataProperty(Page.token, 'com.example/stats', 'hp', 10);
```

`Token.setMetadata(itemIds, metadata)` keeps its existing behavior: it accepts one
ID or an array of IDs and merges a dictionary of entries into each item. It also
accepts an updater function returning the new metadata dictionary. For writing
one entry by key, use `Token.setMetadataValue(tokenId, metadataKey, value)`.

| Legacy method on `tokenMetadata` | Method on `Token` | Arguments |
| --- | --- | --- |
| `getTokenMetadata` | `getMetadata` | `tokenId` |
| `getTokenMetadataValue` | `getMetadataValue` | `tokenId, metadataKey` |
| `setTokenMetadata` | `setMetadataValue` | `tokenId, metadataKey, value` |
| `updateTokenMetadata` | `updateMetadata` | `tokenId, updates` |
| `mergeTokenMetadata` | `mergeMetadataValue` | `tokenId, metadataKey, value` |
| `deleteTokenMetadata` | `deleteMetadataValue` | `tokenId, metadataKey` |
| `getValue` | `getMetadataItemValue` | `tokenId, metadataKey, itemName` |
| `setValue` | `setMetadataItemValue` | `tokenId, metadataKey, itemName, value` |
| `addValue` | `addMetadataItemValue` | `tokenId, metadataKey, itemName, delta` |
| `getFlatValue` | `getMetadataProperty` | `tokenId, metadataKey, propertyName` |
| `setFlatValue` | `setMetadataProperty` | `tokenId, metadataKey, propertyName, value` |
| `getFlatMetadata` | `getMetadataObject` | `tokenId, metadataKey` |
| `onMetadataChange` / `TokenMetadata.onChange` | `onMetadataChange` | `tokenId, metadataKey` |

Item helpers operate on metadata arrays of `{ name, value }` objects, as used by
OwlTrackers. Property helpers operate on metadata objects, as used by StatBubbles.
Property names are literal keys, including spaces or dots. `mergeMetadataValue`
merges one entry's properties shallowly; `updateMetadata` merges top-level entries.
Existing return values, including `0`, `false`, missing values and error handling,
are preserved. The Studio completion menu documents every canonical method.

## Automatic migration

Normalization migrates both pre-v3 imports and existing v3 projects. It covers
global/page computed expressions, nested UI commands (`onclick`, `onrightclick`,
`onupdate`), event watches/conditions/commands, and `${...}` display bindings.
The existing load path saves migrated definitions to IndexedDB while retaining
runtime state. Imports and exports use the same normalization, and repeating it
does not change an already migrated definition. No schema-version bump is needed.

Migration parses JavaScript and rewrites references, including static bracket
access, optional chaining and function references. It preserves comments, literal
strings, static display text, state values and local bindings. It also avoids
introducing a call through `Token` where that name is locally shadowed.

Only `Token` is exposed to scripts. The legacy `tokenMetadata` / `TokenMetadata`
namespaces and the six prefixed global helpers have been removed. Old names
remain only in the migration table for saved projects and imports.

Dynamic method access, namespace aliases and destructured legacy namespaces that
cannot be migrated safely are left intact and reported for a manual update.
Invalid scripts are also left intact and reported in migration messages.
