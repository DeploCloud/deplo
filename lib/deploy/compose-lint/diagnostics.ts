// What a lint says, apart from the YAML parser that finds it.
export type LintSeverity = "error" | "warning" | "info";

const HOST_ACCESS_RULES: readonly string[] = [
  "host-privileges",
  "foreign-volume",
  "bind-mount-absolute",
  "bind-mount-escapes-sandbox",
  "bind-mount-interpolated",
  "host-file-source",
  "foreign-network",
  "build-host-context",
];

export function needsHostAccess(
  diagnostics: readonly { rule: string }[],
): boolean {
  return diagnostics.some((d) => HOST_ACCESS_RULES.includes(d.rule));
}

export interface LintDiagnostic {
  severity: LintSeverity;
  message: string;
  rule: string;
  /** What `app.composeLint.rules.<rule>` needs to say `message` in the reader's language. */
  params?: Record<string, string | number>;
  line: number;
  column?: number;
}

export function hasBlockingErrors(diags: LintDiagnostic[]): boolean {
  return diags.some((d) => d.severity === "error");
}
