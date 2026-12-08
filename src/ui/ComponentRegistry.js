/**
 * Component Registry
 * Maps component types to component classes
 */

import { ButtonComponent } from "./ButtonComponent.js";
import { InputComponent } from "./InputComponent.js";
import { CheckboxComponent } from "./CheckboxComponent.js";
import { CounterComponent } from "./CounterComponent.js";
import { TextComponent } from "./TextComponent.js";
import { TitleComponent } from "./TitleComponent.js";
import { RowComponent } from "./RowComponent.js";
import { StackComponent } from "./StackComponent.js";
import { ValueComponent } from "./ValueComponent.js";
import { DropdownComponent } from "./DropdownComponent.js";
import { MatrixComponent } from "./MatrixComponent.js";
import { DividerComponent } from "./DividerComponent.js";
import { component } from './componentDirective.js';

export class ComponentRegistry {
  static #registry = {
    button: ButtonComponent,
    matrixButton: ButtonComponent,
    input: InputComponent,
    checkbox: CheckboxComponent,
    toggle: CheckboxComponent,
    counter: CounterComponent,
    text: TextComponent,
    title: TitleComponent,
    row: RowComponent,
    stack: StackComponent,
    value: ValueComponent,
    dropdown: DropdownComponent,
    matrix: MatrixComponent,
    divider: DividerComponent,
  };

  /**
   * Get component class for a given type
   * @param {string} type - Component type
   * @returns {Class|null} Component class or null if not found
   */
  static getComponent(type) {
    return this.#registry[type] || null;
  }

  /**
   * Register a custom component
   * @param {string} type - Component type
   * @param {Class} componentClass - Component class
   */
  static register(type, componentClass) {
    this.#registry[type] = componentClass;
  }

  /**
   * Render a component by type
   * @param {string} type - Component type
   * @param {Object} item - Layout item configuration
   * @param {Object} page - Current page object
   * @param {Object} services - Services and callbacks
   * @param {...any} args - Additional arguments for specific components
   * @returns {Object} Lit directive owning the component and its subscriptions
   */
  static render(type, item, page, services, ...args) {
    return component(this.getComponent(type), item, page, services, ...args);
  }
}
