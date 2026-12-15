// The UI supplies this adapter when mounted. Keeping the script API independent
// of the renderer avoids a dependency cycle through the command executor.
let runtime = null;

export function bindMacroHeroRuntime(adapter) {
  runtime = adapter;
  return () => { if (runtime === adapter) runtime = null; };
}

function activeRuntime() {
  if (!runtime) throw new Error('MacroHero: no active sheet');
  return runtime;
}

export const MacroHero = Object.freeze({
  getPage: () => activeRuntime().getPage(),
  getPages: () => activeRuntime().getPages(),
  async setPage(pageId) { return await activeRuntime().setPage(pageId); },
  getTitle: () => activeRuntime().getTitle(),
  setTitle: title => activeRuntime().setTitle(title),
  getPageTitle: pageId => activeRuntime().getPageTitle(pageId),
  setPageTitle: (pageId, title) => activeRuntime().setPageTitle(pageId, title),
});
