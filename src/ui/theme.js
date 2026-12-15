/** Apply Owlbear's palette identically in the runtime and Studio. */
export function applyTheme(theme, root = document.documentElement) {
  const isLight = theme?.mode === 'LIGHT';
  root.classList.toggle('light-mode', isLight);
  const primary = theme?.primary;
  const accent = isLight ? primary?.main : primary?.light || primary?.main;
  const hover = isLight ? primary?.dark || primary?.main : primary?.main || primary?.light;
  for (const [name, value] of [['--mh-accent', accent], ['--mh-accent-hover', hover]]) {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  return isLight;
}
