# Lit rendering

JSON v3, state/computed declarations, commands and integrations remain the data
model. Lit templates render into the regular DOM, without wrapper elements or
Shadow DOM.

## Rendering and lifecycle

- `src/ui.js` mounts navigation and the active page, using keyed `repeat` lists.
  Reloading values retains the existing controls and their focus.
- `ComponentRegistry` maps configuration types to controllers. Checkboxes and
  toggles share a native-label controller; buttons and matrix buttons share an
  action controller.
- `componentDirective.js` owns each controller and its cleanup. A dependency index
  routes store events directly to the affected blocks, batching updates into a
  microtask. The executor has no DOM dependency or separate UI update channel.
- `displayBindings.js` parses scoped interpolations with Acorn, including bracket
  access and nested expressions. Dynamic access subscribes to its required scope.
- `stateBindings.js` handles reading, constrained writes and persistence for all
  fields. Local and remote dependents resolve through one cross-page graph.
  Counters write immediately and debounce their completion work.
- `tooltips.js` owns tooltip listeners and the shared Lit-rendered tooltip.
  `richContent.js` sanitizes Markdown/HTML for both tooltips and text blocks.

Text controls keep drafts during label updates. Async display results are ignored
when stale or disposed. Component cleanup cancels pending field timers and removes
tooltip listeners. Actions persist state through the engine rather than saving the
whole project definition.

## Styles

`src/style.css` imports four modules in `src/styles`: theme, layout, controls and
content. Shared shells, field labels and action states use common classes. Stack
variants are selected by CSS parent context rather than controller flags. Only
configuration-dependent values (colors, columns, sizes) remain as CSS custom
properties in templates; tooltip positions depend on the viewport.

## Verification

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

Browser tests use the real engine and components with a test Owlbear SDK and
simulated Google Sheets reads. They cover every page in `public/default.json`.
The pilot also uses `sheets/Xalithra.json` when present locally; that file remains
outside the repository. Its screenshot is `test-results/xalithra-lit.png`.
The suite checks focus, keyboard controls, persistence, scoped dependencies,
async results, teardown, compact layouts and light/dark themes. It does not
validate a connection to a live Owlbear room or a real Google spreadsheet.
