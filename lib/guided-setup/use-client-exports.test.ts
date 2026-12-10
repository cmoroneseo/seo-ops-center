import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

function unsafeClientExports(source: string, path = 'fixture.tsx'): string[] {
    if (!source.includes('use client')) return [];

    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
    const [first] = file.statements;
    if (!first || !ts.isExpressionStatement(first) || !ts.isStringLiteral(first.expression)
        || first.expression.text !== 'use client') return [];

    const bindings = new Map<string, ts.Expression>();
    const exports = new Map<string, ts.Expression>();
    for (const statement of file.statements) {
        if (ts.isVariableStatement(statement)) {
            const exported = statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
            for (const { name, initializer } of statement.declarationList.declarations) {
                if (!ts.isIdentifier(name) || !initializer) continue;
                bindings.set(name.text, initializer);
                if (exported) exports.set(name.text, initializer);
            }
        } else if (ts.isExportAssignment(statement)) {
            exports.set('default', statement.expression);
        } else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && !statement.isTypeOnly
            && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
            for (const specifier of statement.exportClause.elements) {
                const local = specifier.propertyName ?? specifier.name;
                if (!specifier.isTypeOnly && ts.isIdentifier(local)) {
                    exports.set(specifier.name.text, local);
                }
            }
        }
    }

    function isContextMember(expression: ts.Expression | undefined, seen = new Set<string>()): boolean {
        if (!expression) return false;
        if (ts.isPropertyAccessExpression(expression)) {
            return expression.name.text === 'Provider' || expression.name.text === 'Consumer';
        }
        if (ts.isElementAccessExpression(expression) && ts.isStringLiteral(expression.argumentExpression)) {
            return expression.argumentExpression.text === 'Provider' || expression.argumentExpression.text === 'Consumer';
        }
        if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)
            || ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression)
            || ts.isTypeAssertionExpression(expression)) {
            return isContextMember(expression.expression, seen);
        }
        if (!ts.isIdentifier(expression) || seen.has(expression.text)) return false;
        seen.add(expression.text);
        return isContextMember(bindings.get(expression.text), seen);
    }

    return Array.from(exports, ([name, expression]) => isContextMember(expression) ? name : null)
        .filter(name => name !== null);
}

function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return sourceFiles(path);
        return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
    });
}

test('detects bare Provider and Consumer exports through local bindings', () => {
    for (const [source, expected] of [
        ['export const X = Ctx.Provider', 'X'],
        ['const Ctx = Context.Consumer; export { Ctx }', 'Ctx'],
        ['export default Ctx.Provider', 'default'],
        ['export { Alias as Renamed }; const Alias = Original; const Original = (Ctx.Provider)!', 'Renamed'],
        ['const Member = Ctx["Consumer"]; export default Member', 'default'],
    ]) {
        assert.deepEqual(unsafeClientExports(`// A comment can precede the directive\n'use client';\n${source}`), [expected]);
    }
});

test('allows context objects, wrapper components, and files without a leading use client directive', () => {
    assert.deepEqual(unsafeClientExports(`'use client';
        export const Ctx = createContext(null);
        export function Foo({ children }) { return <Ctx.Provider value={null}>{children}</Ctx.Provider> }
    `), []);
    assert.deepEqual(unsafeClientExports(`const first = 1; 'use client'; export const X = Ctx.Provider`), []);
});

test('use client modules export component wrappers for Providers and Consumers', () => {
    const violations = ['app', 'components', 'lib'].flatMap(sourceFiles).flatMap(path =>
        unsafeClientExports(readFileSync(path, 'utf8'), path).map(name => `${path}: ${name}`),
    );
    assert.deepEqual(violations, [], 'Wrap these Provider or Consumer exports in a client component.');
});
