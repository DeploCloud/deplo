import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import ts from "typescript";
import {
  buildSchema,
  getNullableType,
  isEnumType,
  isInputObjectType,
  isListType,
  isRequiredInputField,
  parse,
  typeFromAST,
  type GraphQLInputType,
} from "graphql";

const schema = buildSchema(readFileSync("lib/graphql/schema.graphql", "utf8"));

// What a written-out value gets wrong for its input type. A value read from elsewhere is skipped.
function wrong(node: ts.Expression, type: GraphQLInputType): string[] {
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
    return wrong(node.expression, type);
  if (ts.isConditionalExpression(node))
    return [...wrong(node.whenTrue, type), ...wrong(node.whenFalse, type)];
  const t = getNullableType(type);
  if (isListType(t))
    return ts.isArrayLiteralExpression(node)
      ? node.elements.flatMap((e) =>
          ts.isSpreadElement(e) ? [] : wrong(e, t.ofType),
        )
      : [];
  if (isEnumType(t))
    return ts.isStringLiteral(node) && !t.getValue(node.text)
      ? [`"${node.text}" is not a ${t.name}`]
      : [];
  if (!isInputObjectType(t) || !ts.isObjectLiteralExpression(node)) return [];
  const fields = t.getFields();
  const given = new Set<string>();
  const spread = node.properties.some(ts.isSpreadAssignment);
  const bad = node.properties.flatMap((p) => {
    if (!p.name || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)))
      return [];
    const name = p.name.text;
    given.add(name);
    if (!fields[name]) return [`${t.name} has no "${name}"`];
    return ts.isPropertyAssignment(p)
      ? wrong(p.initializer, fields[name].type)
      : [];
  });
  if (!spread)
    for (const f of Object.values(fields))
      if (isRequiredInputField(f) && !given.has(f.name))
        bad.push(`${t.name} needs "${f.name}"`);
  return bad;
}

const read = (file: string, src: string) =>
  ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);

/** The documents a file names at its top level. */
function documentsOf(sf: ts.SourceFile): Map<string, string> {
  const docs = new Map<string, string>();
  for (const s of sf.statements)
    if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          ts.isStringLiteralLike(d.initializer)
        )
          docs.set(d.name.text, d.initializer.text);
  return docs;
}

function check(
  sf: ts.SourceFile,
  imported: Map<string, string | null> = new Map(),
): { calls: number; bad: string[] } {
  const own = documentsOf(sf);
  const bad: string[] = [];
  let calls = 0;
  const visit = (n: ts.Node) => {
    ts.forEachChild(n, visit);
    if (
      !ts.isCallExpression(n) ||
      !ts.isIdentifier(n.expression) ||
      !/^gql(Action|Subscribe)?$/.test(n.expression.text)
    )
      return;
    const [arg, vars] = n.arguments;
    const doc = !arg
      ? null
      : ts.isIdentifier(arg)
        ? (own.get(arg.text) ?? imported.get(arg.text))
        : ts.isStringLiteralLike(arg) && arg.text;
    if (!doc) return;
    if (!vars || !ts.isObjectLiteralExpression(vars)) return;
    calls++;
    const op = parse(doc).definitions.find(
      (d) => d.kind === "OperationDefinition",
    );
    for (const p of vars.properties) {
      if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) continue;
      const name = p.name.text;
      const def = op?.variableDefinitions?.find(
        (v) => v.variable.name.value === name,
      );
      const type =
        def && (typeFromAST(schema, def.type) as GraphQLInputType | undefined);
      if (!type) continue;
      const { line } = sf.getLineAndCharacterOfPosition(p.getStart());
      for (const w of wrong(p.initializer, type))
        bad.push(`${sf.fileName}:${line + 1} $${name}: ${w}`);
    }
  };
  visit(sf);
  return { calls, bad };
}

test("a field the API renamed and a value it does not know are caught", () => {
  const src = `const DOC = "mutation($input: MintRegistrationLinkInput!) { mintRegistrationLink(input: $input) }";
     gqlAction(DOC, { input: { mode: "existing_teams", teamAssignments: [{ teamId, role: "member" }, { teamId, rank: "boss" }] } });`;
  const { bad } = check(read("x.ts", src));
  assert.deepEqual(bad, [
    'x.ts:2 $input: RegistrationTeamAssignmentInput has no "role"',
    'x.ts:2 $input: RegistrationTeamAssignmentInput needs "rank"',
    'x.ts:2 $input: "boss" is not a MemberRank',
  ]);
});

test("every value the panel writes out fits the API", () => {
  let calls = 0;
  const bad: string[] = [];
  const files = globSync("{app,components}/**/*.{ts,tsx}")
    .filter((f) => !/\.test\.tsx?$/.test(f))
    .map((f) => read(f, readFileSync(f, "utf8")));
  // An imported document is found by its name, unless two files use that name.
  const shared = new Map<string, string | null>();
  for (const sf of files)
    for (const [name, doc] of documentsOf(sf))
      shared.set(name, shared.has(name) ? null : doc);
  for (const sf of files) {
    const found = check(sf, shared);
    calls += found.calls;
    bad.push(...found.bad);
  }
  assert.ok(calls > 200, `only ${calls} calls found - the scan is broken`);
  assert.deepEqual(bad, []);
});
