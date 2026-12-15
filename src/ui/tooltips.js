import { render, nothing } from 'lit';
import { splitDisplayText } from './displayBindings.js';
import { richContent } from './richContent.js';
import { scriptMath } from '../scriptMath.js';

const bindings = new WeakMap();
let tooltip;
let owner;
let describedElement;
let generation = 0;

function clearDescription() {
  if (!describedElement) return;
  const ids = (describedElement.getAttribute('aria-describedby') || '').split(' ').filter(id => id && id !== 'mh-tooltip');
  if (ids.length) describedElement.setAttribute('aria-describedby', ids.join(' '));
  else describedElement.removeAttribute('aria-describedby');
  describedElement = null;
}

function getTooltip() {
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.id = 'mh-tooltip';
    tooltip.role = 'tooltip';
    tooltip.hidden = true;
    document.body.appendChild(tooltip);
  }
  return tooltip;
}

function evaluate(source, scopes) {
  return splitDisplayText(source).map(part => {
    if (part.text !== undefined) return part.text;
    try {
      const value = new Function('Page', 'Global', 'Pages', 'Math', `return (${part.expression})`)(
        scopes.Page || {}, scopes.Global || {}, scopes.Pages || {}, scriptMath,
      );
      return value == null ? part.source : String(value);
    } catch { return part.source; }
  }).join('');
}

function position(event) {
  const gap = 10;
  if (!Number.isFinite(event.clientX)) {
    const rect = owner.getBoundingClientRect();
    event = { clientX: rect.left, clientY: rect.bottom };
  }
  const { width, height } = tooltip.getBoundingClientRect();
  const left = event.clientX + gap + width > window.innerWidth ? event.clientX - width - gap : event.clientX + gap;
  const top = event.clientY + gap + height > window.innerHeight ? event.clientY - height - gap : event.clientY + gap;
  tooltip.style.left = `${Math.max(gap, left)}px`;
  tooltip.style.top = `${Math.max(gap, top)}px`;
}

export function bindTooltip(element, source, getScopes) {
  const show = async event => {
    if (event.type === 'focusin') event.stopPropagation();
    const current = ++generation;
    clearDescription();
    owner = element;
    const target = getTooltip();
    let text = evaluate(source, getScopes());
    if (text.includes('${')) {
      await new Promise(resolve => setTimeout(resolve, 80));
      if (current !== generation || owner !== element) return;
      text = evaluate(source, getScopes());
    }
    render(richContent(source, text), target);
    target.hidden = false;
    if (event.type === 'focusin') {
      describedElement = event.target;
      describedElement.setAttribute('aria-describedby', [describedElement.getAttribute('aria-describedby'), target.id].filter(Boolean).join(' '));
    }
    position(event);
  };
  const move = event => { if (owner === element) position(event); };
  const hide = event => {
    if (owner !== element) return;
    generation++;
    clearDescription();
    owner = null;
    tooltip.hidden = true;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const showParent = bindings.get(parent);
      if (showParent && event.relatedTarget instanceof Node && parent.contains(event.relatedTarget)) {
        showParent(event);
        break;
      }
    }
  };
  const escape = event => { if (event.key === 'Escape') hide(event); };
  bindings.set(element, show);
  element.addEventListener('mouseenter', show);
  element.addEventListener('mousemove', move);
  element.addEventListener('mouseleave', hide);
  element.addEventListener('focusin', show);
  element.addEventListener('focusout', hide);
  element.addEventListener('keydown', escape);
  return () => {
    bindings.delete(element);
    element.removeEventListener('mouseenter', show);
    element.removeEventListener('mousemove', move);
    element.removeEventListener('mouseleave', hide);
    element.removeEventListener('focusin', show);
    element.removeEventListener('focusout', hide);
    element.removeEventListener('keydown', escape);
    if (owner === element) {
      generation++;
      clearDescription();
      owner = null;
      tooltip.hidden = true;
    }
  };
}

export function disposeTooltips() {
  generation++;
  clearDescription();
  owner = null;
  if (tooltip) {
    render(nothing, tooltip);
    tooltip.remove();
    tooltip = null;
  }
}
