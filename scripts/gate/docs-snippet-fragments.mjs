/**
 * Turn a documentation code fence into a file TypeScript can check strictly.
 *
 * Package guides show fragments: a hook call with no import, `await` at the top
 * level, a `return` from a component body, or placeholders such as `provider`
 * the reader supplies. Copying them into a test fixture would let the guide
 * drift. Instead each fence is compiled as written, inside a small harness:
 *
 * - the names the guide's packages export are imported for it, unless the
 *   fence imports or declares that name itself;
 * - the guide's placeholders (`context`) are declared ambiently;
 * - a fence without a top-level `export` runs inside an async function, so a
 *   top-level `return` or `await` is valid and its own declarations shadow
 *   the harness. Its imports and `declare` statements stay at module level.
 *
 * Nothing in the fence is rewritten, so a wrong field, a missing null check or
 * an event handler typed as the whole union fails exactly as it does for a
 * reader who pastes it into a strict project.
 */
import ts from 'typescript';

/** The fences of a markdown file whose language is one of `languages`. */
export function fences(markdown, languages) {
  const pattern = new RegExp('```(' + languages.join('|') + ')\\n([\\s\\S]*?)\\n```', 'g');
  return [...markdown.matchAll(pattern)].map((match) => ({ language: match[1], code: match[2] }));
}

/** Names a statement brings into module scope. */
function declaredNames(statement) {
  const names = [];
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    if (clause?.name) names.push(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.push(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) names.push(element.name.text);
  } else if (ts.isVariableStatement(statement)) {
    const collect = (name) => {
      if (ts.isIdentifier(name)) names.push(name.text);
      else for (const element of name.elements) if (!ts.isOmittedExpression(element)) collect(element.name);
    };
    for (const declaration of statement.declarationList.declarations) collect(declaration.name);
  } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) {
    names.push(statement.name.text);
  }
  return names;
}

const hasModifier = (node, kind) => !!ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === kind);

/**
 * Build the checked source for one fence.
 *
 * @param code      the fence's text, unchanged
 * @param options.tsx       whether the fence is TSX
 * @param options.imports   ordered `[moduleSpecifier, exportedNames[]]`; an
 *                          earlier module wins a name two modules export
 * @param options.context   ambient declarations for the guide's placeholders,
 *                          `{ name: 'declare const name: Type;' }`
 */
export function harness(code, { tsx = false, imports = [], context = {} } = {}) {
  const source = ts.createSourceFile(tsx ? 'fence.tsx' : 'fence.ts', code, ts.ScriptTarget.Latest, true,
    tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const isModule = source.statements.some((statement) => ts.isExportAssignment(statement) || ts.isExportDeclaration(statement) ||
    hasModifier(statement, ts.SyntaxKind.ExportKeyword));
  const hoisted = [];
  const body = [];
  const moduleNames = new Set();
  for (const statement of source.statements) {
    const text = code.slice(statement.getFullStart(), statement.end);
    const atTop = ts.isImportDeclaration(statement) || hasModifier(statement, ts.SyntaxKind.DeclareKeyword) ||
      ts.isModuleDeclaration(statement) || isModule;
    if (atTop) {
      hoisted.push(text);
      for (const name of declaredNames(statement)) moduleNames.add(name);
    } else body.push(text);
  }
  const taken = new Set(moduleNames);
  const prelude = [];
  for (const [name, declaration] of Object.entries(context)) {
    if (taken.has(name)) continue;
    taken.add(name);
    prelude.push(declaration);
  }
  for (const [specifier, names] of imports) {
    const free = names.filter((name) => !taken.has(name));
    free.forEach((name) => taken.add(name));
    if (free.length) prelude.unshift(`import { ${free.join(', ')} } from '${specifier}';`);
  }
  const wrapped = body.length ? `\nexport async function __documentedExample() {${body.join('')}\n}\n` : '\nexport {};\n';
  return `${prelude.join('\n')}\n${hoisted.join('')}${wrapped}`;
}

/** Every name (value or type) a module's public declarations export. */
export function exportedNames(program, file, specifier) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const declaration = source.statements.find((statement) => ts.isImportDeclaration(statement) &&
    statement.moduleSpecifier.text === specifier);
  const symbol = declaration && checker.getSymbolAtLocation(declaration.moduleSpecifier);
  if (!symbol) throw new Error(`Cannot resolve ${specifier} for the documentation harness`);
  return checker.getExportsOfModule(symbol).map((entry) => entry.name).filter((name) => name !== 'default');
}
