"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { indentOnInput, bracketMatching } from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import {
  autocompletion,
  completionKeymap,
  type CompletionSource,
} from "@codemirror/autocomplete";
import type { LintDiagnostic } from "@/lib/deploy/compose-lint/diagnostics";
import { lintCompose } from "@/lib/deploy/compose-lint/lint";
import { imageCompletionSource } from "@/components/apps/compose-image-complete";
import { lintText } from "@/components/apps/compose-lint-summary";
import {
  deploSyntaxHighlighting,
  deploTheme,
  EDITOR_MAX_HEIGHT,
  yamlExtensions,
} from "@/components/apps/editor-theme";
import { useBrand } from "@/components/brand/brand-provider";
import { useFormats } from "@/lib/i18n/format";

function toCmDiagnostic(
  view: EditorView,
  d: LintDiagnostic,
  message: string,
): Diagnostic | null {
  const doc = view.state.doc;
  const lineNo = Math.min(Math.max(d.line, 1), doc.lines);
  const line = doc.line(lineNo);
  const from = d.column
    ? Math.min(line.from + d.column - 1, line.to)
    : line.from;
  return {
    from,
    to: line.to,
    severity: d.severity,
    message,
    source: d.rule,
  };
}

const composeLinter = (brand: string, text: (d: LintDiagnostic) => string) =>
  linter(
    (view) => {
      const source = view.state.doc.toString();
      const diags = lintCompose(source, brand);
      return diags
        .map((d) => toCmDiagnostic(view, d, text(d)))
        .filter((d): d is Diagnostic => d !== null);
    },
    { delay: 250 },
  );

interface ComposeEditorProps {
  value: string;
  onChange: (value: string) => void;
  onDiagnostics?: (diagnostics: LintDiagnostic[]) => void;
  readOnly?: boolean;
  placeholder?: string;
  minHeight?: number;
  maxHeight?: string;
}

export function ComposeEditor({
  value,
  onChange,
  onDiagnostics,
  readOnly = false,
  placeholder = 'services:\n  app:\n    image: nginx:1.27\n    ports:\n      - "8080:80"',
  minHeight = 360,
  maxHeight = EDITOR_MAX_HEIGHT,
}: ComposeEditorProps) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const viewRef = React.useRef<EditorView | null>(null);
  const onChangeRef = React.useRef(onChange);
  const onDiagnosticsRef = React.useRef(onDiagnostics);
  React.useEffect(() => {
    onChangeRef.current = onChange;
    onDiagnosticsRef.current = onDiagnostics;
  });

  const [heightComp] = React.useState(() => new Compartment());
  const f = useFormats();
  const brand = useBrand().name;
  const official = useTranslations("app.image")("official");
  const lint = useTranslations("app.composeLint");

  React.useEffect(() => {
    if (!hostRef.current) return;

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        const next = update.state.doc.toString();
        onChangeRef.current(next);
        onDiagnosticsRef.current?.(lintCompose(next, brand));
      }
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        indentOnInput(),
        bracketMatching(),
        ...yamlExtensions(),
        deploSyntaxHighlighting,
        cmPlaceholder(placeholder),
        autocompletion({
          override: [
            ((context) =>
              imageCompletionSource(f, official, context)) as CompletionSource,
          ],
          icons: false,
          activateOnTyping: true,
        }),
        composeLinter(brand, (d) => lintText(lint, d)),
        lintGutter(),
        keymap.of([
          ...completionKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        heightComp.of(
          EditorView.theme({
            "&": { maxHeight },
            ".cm-scroller": { minHeight: `${minHeight}px`, overflow: "auto" },
          }),
        ),
        deploTheme,
        EditorView.lineWrapping,
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        updateListener,
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    onDiagnosticsRef.current?.(lintCompose(value, brand));

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    // The editor holds LF only: a CRLF file would read as edited on open.
    if (current !== value.replace(/\r\n?/g, "\n")) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      className="overflow-hidden rounded-xl border border-input"
      style={{ minHeight }}
    />
  );
}
