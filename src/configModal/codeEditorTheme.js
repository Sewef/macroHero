import { EditorView } from "codemirror";
import { Prec } from "@codemirror/state";

export const macroHeroTheme = Prec.high(EditorView.theme({
  "&": {
    backgroundColor: "var(--mh-control)",
    color: "var(--mh-text)",
    border: "1px solid var(--mh-border-light)",
    borderRadius: "var(--radius-sm)",
    fontSize: "var(--font-sm)",
  },
  "&.cm-focused": {
    outline: "none",
    borderColor: "var(--mh-accent)",
    boxShadow: "var(--focus-ring)",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.45",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--mh-text)",
  },
  ".cm-content": {
    minHeight: "var(--cm-min-height, 120px)",
    padding: "8px 0",
  },
  ".cm-line": {
    padding: "0 10px",
  },
  ".cm-gutters": {
    backgroundColor: "color-mix(in srgb, var(--mh-control) 82%, black)",
    color: "var(--mh-text-label)",
    borderRight: "1px solid var(--mh-border)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--mh-accent) 9%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--mh-accent) 11%, transparent)",
    color: "var(--mh-text)",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--mh-accent) 35%, transparent)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--mh-surface)",
    border: "1px solid var(--mh-border-light)",
    borderRadius: "var(--radius-sm)",
    color: "var(--mh-text)",
    boxShadow: "var(--shadow-md)",
  },
  ".cm-tooltip-autocomplete > ul": {
    maxWidth: "min(520px, 72vw)",
  },
  ".cm-completionInfo": {
    maxWidth: "420px",
  },
  ".mh-completion-doc": {
    padding: "10px 12px",
    fontFamily: "var(--font-sans)",
    fontSize: "var(--font-xs)",
    lineHeight: "1.45",
  },
  ".mh-completion-signature": {
    display: "block",
    marginBottom: "7px",
    color: "var(--mh-accent-hover)",
    fontFamily: "var(--font-mono)",
    whiteSpace: "pre-wrap",
  },
  ".mh-completion-description": {
    margin: "0 0 8px",
  },
  ".mh-completion-parameters": {
    display: "grid",
    gridTemplateColumns: "max-content 1fr",
    gap: "4px 10px",
    margin: "8px 0",
  },
  ".mh-completion-parameters dt": {
    color: "var(--mh-accent-hover)",
    fontFamily: "var(--font-mono)",
  },
  ".mh-completion-parameters dd": {
    margin: "0",
    color: "var(--mh-text-secondary)",
  },
  ".mh-completion-example, .mh-completion-note": {
    margin: "8px 0 0",
    color: "var(--mh-text-secondary)",
  },
  ".mh-completion-example code": {
    color: "var(--mh-success)",
    fontFamily: "var(--font-mono)",
  },
  ".cm-diagnostic": {
    padding: "3px 6px",
  },
  ".cm-diagnosticText": {
    fontSize: "var(--font-xs)",
  },
}, { dark: true }));
