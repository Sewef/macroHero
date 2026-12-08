import { render, nothing } from 'lit';
import { splitDisplayText } from './displayBindings.js';
import { richContent } from './richContent.js';

const bindings = new WeakMap();
let tooltip;
let owner;
let generation = 0;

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
      const value = new Function('Page', 'Global', 'Pages', `return (${part.expression})`)(
        scopes.Page || {}, scopes.Global || {}, scopes.Pages || {},
      );
      return value == null ? part.source : String(value);
    } catch { return part.source; }
  }).join('');
}

function position(event) {
  const gap = 10;
  const { width, height } = tooltip.getBoundingClientRect();
  const left = event.clientX + gap + width > window.innerWidth ? event.clientX - width - gap : event.clientX + gap;
  const top = event.clientY + gap + height > window.innerHeight ? event.clientY - height - gap : event.clientY + gap;
  tooltip.style.left = `${Math.max(gap, left)}px`;
  tooltip.style.top = `${Math.max(gap, top)}px`;
}

export function bindTooltip(element, source, getScopes) {
  const show = async event => {
    const current = ++generation;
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
    position(event);
  };
  const move = event => { if (owner === element) position(event); };
  const hide = event => {
    if (owner !== element) return;
    generation++;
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
  bindings.set(element, show);
  element.addEventListener('mouseenter', show);
  element.addEventListener('mousemove', move);
  element.addEventListener('mouseleave', hide);
  return () => {
    bindings.delete(element);
    element.removeEventListener('mouseenter', show);
    element.removeEventListener('mousemove', move);
    element.removeEventListener('mouseleave', hide);
    if (owner === element) {
      generation++;
      owner = null;
      tooltip.hidden = true;
    }
  };
}

export function disposeTooltips() {
  generation++;
  owner = null;
  if (tooltip) {
    render(nothing, tooltip);
    tooltip.remove();
    tooltip = null;
  }
}
