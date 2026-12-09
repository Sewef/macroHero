# Lit rendering

JSON v3, state/computed declarations, commands and integrations remain the data
model. Runtime Lit templates render into the regular DOM without wrapper elements.
The Studio design surface isolates the same components and styles in Shadow DOM.

## Rendering and lifecycle

- `src/ui.js` mounts navigation and the active page, using keyed `repeat` lists.
  Reloading values retains the existing controls and their focus. Each page keeps
  its scroll position; the header and page tabs stay accessible. Page tabs wrap
  onto multiple lines when the window is narrow.
  Runtime and Studio tabs share arrow-key, Home and End navigation.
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
  Tooltips support pointer and keyboard focus, with Escape to dismiss them.
  `richContent.js` sanitizes Markdown/HTML for both tooltips and text blocks.

Computed values publish loading, ready and error statuses through the store.
Value fields distinguish missing data from errors and valid zero/false values.
They retain the last successful result while refreshing, including empty results.
Only the first load shows a placeholder; refreshes keep `aria-busy` set until the
new value and its final status are published together. Failed results show an
error and do not count as a usable cache on retry.
Actions and refreshes report their loading and error states on their controls.
Buttons accept an optional `variant`: `default`, `primary` or `danger`. Empty
pages and projects offer guidance to the settings editor.

Text controls keep drafts during label updates. Async display results are ignored
when stale or disposed. Component cleanup cancels pending field timers and removes
tooltip listeners. Actions persist state through the engine rather than saving the
whole project definition.

Project definitions and mutable state use the room-scoped IndexedDB repository;
see [storage.md](storage.md) for its layout, migration and save semantics.

## Styles

`src/style.css` imports theme, scrollbar, layout, controls and content modules
from `src/styles`. Shared shells, field labels and action states use common classes. Stack
variants are selected by CSS parent context rather than controller flags. Only
configuration-dependent values (colors, columns, sizes) remain as CSS custom
properties in templates; tooltip positions depend on the viewport.

`tokens.css` supplies the type scale, spacing and interaction sizes to both the
runtime and Studio. Runtime pages retain compact spacing: rows share the available
width on one line, and matrices respect their configured column count. Controls
shrink within those columns while labels wrap and focus/disabled states remain
visible. `studio.css` adjusts the editor layout for smaller windows, with panel
switching in compact windows.
Standard fields are 28px tall and actions start at 30px, growing for multiline
labels. Value placeholders reserve the same line height as resolved values,
including inside stacks, so loading and refreshes do not move surrounding content.

`markdown.css` gives runtime text and Studio previews the same compact typography:
body text uses the small UI size, headings have a restrained scale, and paragraphs,
lists and quotations use explicit short margins. Code blocks scroll horizontally
within the text block. Tooltip typography remains separate for its smaller surface.

Studio associates labels with native fields and code editors. Field errors appear
beside the affected control. Its status distinguishes pending field edits, unsaved
project changes and saved changes. Valid variable/event drafts are applied when
navigating away or saving the project; invalid drafts keep the affected field open.
Studio's explorer exposes the object hierarchy of each page. The central design
surface selects and moves objects, and the component palette inserts them into
the selected layout or beside the selected object. Rows, stacks and matrices
remain explicit containers; matrices accept only matrix buttons. The canvas can
be zoomed without changing the saved layout. Its controls are read-only and it
does not evaluate computed expressions. The expanded preview renders the actual
runtime in a separate frame and blocks control interactions. Its computed expressions
still run normally and can call integrations, so previewing a project can execute
effects in those expressions. Variable references are found by static analysis;
dynamic or invalid scripts may not be fully represented.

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
Studio tests also cover inline validation, JSON errors, pending drafts, saving,
keyboard tabs and responsive layouts. Editor screenshots are written to
`test-results/studio-{1240,768,320}.png`.
