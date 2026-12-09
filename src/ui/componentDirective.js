import { nothing } from 'lit';
import { directive, PartType } from 'lit/directive.js';
import { AsyncDirective } from 'lit/async-directive.js';
import { eventBus } from '../events/EventBus.js';
import { variableStore } from '../stores/VariableStore.js';
import { componentDependencies } from './displayBindings.js';

const listenersByDependency = new Map();
let eventUnsubscribers = [];

function subscribeBindings(dependencies, callback) {
  if (!dependencies.size) return () => {};
  for (const key of dependencies) {
    if (!listenersByDependency.has(key)) listenersByDependency.set(key, new Set());
    listenersByDependency.get(key).add(callback);
  }
  if (!eventUnsubscribers.length) {
    let globalValues = { ...variableStore.globalVariablesResolved };
    const changed = (name, value, pageIndex, statusOnly = false) => {
      if (pageIndex == null && !statusOnly) globalValues[name] = value;
      const scope = pageIndex == null ? 'Global'
        : (variableStore.config?.pages?.[pageIndex]?.id || `page_${pageIndex + 1}`);
      const callbacks = new Set([
        ...(listenersByDependency.get(`${scope}.${name}`) || []),
        ...(listenersByDependency.get(`${scope}.*`) || []),
        ...(pageIndex == null ? [] : (listenersByDependency.get('Pages.*') || [])),
      ]);
      callbacks.forEach(callback => callback(name, value, pageIndex, statusOnly));
    };
    eventUnsubscribers = [eventBus.on('store:variableResolved', changed)];
    eventUnsubscribers.push(eventBus.on('store:variableStatusChanged', (name, status, index) => changed(name, status, index, true)));
    eventUnsubscribers.push(eventBus.on('store:globalVariablesResolved', values => {
      const previous = globalValues;
      globalValues = { ...values };
      for (const name of new Set([...Object.keys(previous), ...Object.keys(values)])) {
        if (!Object.is(previous[name], values[name])) changed(name, values[name], null);
      }
    }));
  }
  return () => {
    for (const key of dependencies) {
      const listeners = listenersByDependency.get(key);
      listeners?.delete(callback);
      if (!listeners?.size) listenersByDependency.delete(key);
    }
    if (!listenersByDependency.size) {
      eventUnsubscribers.forEach(unsubscribe => unsubscribe());
      eventUnsubscribers = [];
    }
  };
}

// Each rendered block owns its controller, subscription and deferred updates.
// No wrapper element is inserted, so existing flex/grid CSS keeps working.
class ComponentDirective extends AsyncDirective {
  constructor(partInfo) {
    super(partInfo);
    if (partInfo.type !== PartType.CHILD) throw new Error('Components require a child binding');
    this.unsubscribers = [];
    this.queued = false;
  }

  render(Component, item, page, services, presentation = {}) {
    this.args = [Component, item, page, services, presentation];
    if (!Component) { this.dispose(); return nothing; }
    if (!this.component || this.Component !== Component || this.component.item !== item
      || this.component.page !== page || this.component.services !== services) {
      this.dispose();
      this.Component = Component;
      this.component = new Component(item, page, services);
      if (services.decorateComponentRoot) {
        const attachRoot = this.component.attachRoot;
        this.component.attachRoot = element => {
          attachRoot(element);
          if (element) services.decorateComponentRoot(element, item, page, presentation);
        };
      }
      this.component.requestUpdate = () => this.schedule();
      const pageKey = page.id || `page_${(page._pageIndex ?? 0) + 1}`;
      this.dependencies = componentDependencies(item, pageKey);
      this.subscribe();
    }
    this.component.presentation = presentation;
    return this.component.render();
  }

  subscribe() {
    if (this.unsubscribers.length || !this.component) return;
    const changed = (name, value, pageIndex, statusOnly) => {
      const component = this.component;
      if (!statusOnly) {
        component.variableChanged?.(name, value, pageIndex);
        component.invalidateText();
      }
      this.schedule();
    };
    this.unsubscribers = [subscribeBindings(this.dependencies, changed)];
  }

  schedule() {
    if (this.queued || !this.isConnected || !this.component) return;
    this.queued = true;
    const component = this.component;
    queueMicrotask(() => {
      this.queued = false;
      if (this.isConnected && this.component === component) this.setValue(component.render());
    });
  }

  disconnected() {
    this.dispose();
  }

  reconnected() {
    // A cached Lit part may reconnect; rebuild its controller and handlers.
    this.setValue(this.render(...this.args));
  }

  dispose() {
    this.unsubscribers.forEach(unsubscribe => unsubscribe());
    this.unsubscribers = [];
    this.component?.cleanup();
    this.component = null;
  }
}

export const component = directive(ComponentDirective);
