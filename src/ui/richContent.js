import { unsafeHTML } from 'lit/directives/unsafe-html.js';
import { parseMd, sanitizeHtml, MD_PATTERN } from './markdownUtils.js';

// The original source chooses the format. Evaluated plain text is never HTML.
export function richContent(source, evaluated = source) {
  if (MD_PATTERN.test(source)) return unsafeHTML(parseMd(evaluated));
  if (source.includes('<')) return unsafeHTML(sanitizeHtml(evaluated));
  return evaluated;
}
