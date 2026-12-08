let nextId = 0;
const listening = new WeakSet();

export function enhanceForm(root) {
  if (!root) return;
  root.querySelectorAll('.input-group').forEach(group => {
    const control = group.querySelector('input:not([type="checkbox"]), select, textarea');
    const label = group.querySelector('label');
    if (!control || !label || label.contains(control)) return;
    control.id ||= `studio-field-${++nextId}`;
    label.id ||= `${control.id}-label`;
    label.htmlFor = control.id;
    const content = group.querySelector('.cm-content');
    if (content) {
      content.setAttribute('aria-labelledby', label.id);
      label.onclick = () => content.focus();
    }
  });
}

export function clearFieldError(control) {
  if (typeof control === 'string') control = document.getElementById(control);
  if (!control) return;
  const errorId = control.dataset.errorId;
  document.getElementById(errorId)?.remove();
  for (const target of [control, control.closest('.input-group')?.querySelector('.cm-content')]) {
    if (!target) continue;
    target.removeAttribute('aria-invalid');
    const ids = (target.getAttribute('aria-describedby') || '').split(' ').filter(id => id && id !== errorId);
    if (ids.length) target.setAttribute('aria-describedby', ids.join(' '));
    else target.removeAttribute('aria-describedby');
  }
  delete control.dataset.errorId;
}

export function setFieldError(control, message, focus = true) {
  if (typeof control === 'string') control = document.getElementById(control);
  if (!control) return false;
  clearFieldError(control);
  control.id ||= `studio-field-${++nextId}`;
  const error = document.createElement('small');
  error.id = `${control.id}-error`;
  error.className = 'field-error';
  error.setAttribute('role', 'alert');
  error.textContent = message;
  (control.closest('.input-group') || control.parentElement).appendChild(error);
  control.dataset.errorId = error.id;
  const content = control.closest('.input-group')?.querySelector('.cm-content');
  for (const target of [control, content]) {
    if (!target) continue;
    target.setAttribute('aria-invalid', 'true');
    target.setAttribute('aria-describedby', [target.getAttribute('aria-describedby'), error.id].filter(Boolean).join(' '));
  }
  if (!listening.has(control)) {
    control.addEventListener('input', () => clearFieldError(control));
    listening.add(control);
  }
  if (focus) (content || control).focus();
  return false;
}

export function clearFormErrors(root) {
  root?.querySelectorAll('[data-error-id]').forEach(clearFieldError);
}
