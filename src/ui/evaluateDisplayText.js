import { splitDisplayText } from './displayBindings.js';
import { variableEngine } from '../engines/VariableEngine.js';

// Every interpolation uses the same context and engine, regardless of how many
// expressions surround it. Await all results before publishing the complete text.
export async function evaluateDisplayText(source, scopes) {
  const resolved = { ...scopes.Global, ...scopes.Page };
  const values = await Promise.all(splitDisplayText(source).map(async part => {
    if (part.text !== undefined) return part.text;
    try {
      const value = await variableEngine.evaluateExpression(part.expression, resolved, scopes, { throwErrors: true });
      return value == null ? '' : String(value);
    } catch (error) {
      throw new Error(`Display expression ${part.source}: ${error?.message || String(error)}`, { cause: error });
    }
  }));
  return values.join('');
}
