import * as ts from "typescript/ast";

import { everyNode, isWithin } from "./source.ts";

/** Names that no `const` may have, and those that lint keeps for the language. */
const KEPT = new Set(
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof undefined var void while with yield".split(
    " ",
  ),
);

interface Bound {
  readonly name: string;
  readonly at: number;
  /** All in which it is known. */
  readonly scope: ts.Node;
}

const isScope = (node: ts.Node): boolean =>
  ts.isBlock(node) ||
  ts.isSourceFile(node) ||
  ts.isFunctionLike(node) ||
  ts.isForStatement(node) ||
  ts.isForOfStatement(node) ||
  ts.isForInStatement(node) ||
  ts.isCatchClause(node) ||
  ts.isCaseBlock(node);

const scopeOf = (node: ts.Node): ts.Node => {
  let scope = node.parent;
  while (!isScope(scope)) {
    scope = scope.parent;
  }
  return scope;
};

const isBinding = ({ parent }: ts.Identifier, node: ts.Identifier): boolean =>
  (ts.isVariableDeclaration(parent) ||
    ts.isParameterDeclaration(parent) ||
    ts.isBindingElement(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isClassDeclaration(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportClause(parent)) &&
  parent.name === node;

/** Not the `name` of `it.name`, `{ name: … }` or `{ name: other } = …`. */
const isRead = ({ parent }: ts.Identifier, node: ts.Identifier): boolean =>
  !(
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isBindingElement(parent) && parent.propertyName === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    (ts.isPropertySignatureDeclaration(parent) && parent.name === node)
  );

/** Which names a file has, and where. */
export const namesIn = (source: ts.SourceFile) => {
  const bound: Array<Bound> = [];
  const read: Array<{ readonly name: string; readonly node: ts.Identifier }> = [];
  everyNode(source, (node) => {
    if (!ts.isIdentifier(node)) {
      return;
    }
    if (isBinding(node, node)) {
      const declaration = ts.isFunctionDeclaration(node.parent) || ts.isClassDeclaration(node.parent);
      bound.push({ name: node.text, at: node.pos, scope: scopeOf(declaration ? node.parent : node) });
    } else if (isRead(node, node)) {
      read.push({ name: node.text, node });
    }
  });

  return {
    isKnown: (name: string): boolean => bound.some((one) => one.name === name),
    /**
     * Whether a `const` of that name in this block would be another one's too: one that is there or around it, one
     * that is made in what comes after it, which lint refuses, or one of the language that the block reads.
     */
    isTaken: (name: string, block: ts.Node, from: number): boolean =>
      KEPT.has(name) ||
      bound.some(
        (one) => one.name === name && (isWithin(block, one.scope) || (isWithin(one.scope, block) && one.at >= from)),
      ) ||
      (!bound.some((one) => one.name === name) && read.some((one) => one.name === name && isWithin(one.node, block))),
  };
};
export type Names = ReturnType<typeof namesIn>;
