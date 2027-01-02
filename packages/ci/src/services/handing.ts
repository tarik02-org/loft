import * as ts from "typescript/ast";
import { SymbolFlags } from "typescript/sync";
import type { Checker } from "typescript/sync";

import { bodyOfFn, effectApi, isForTests } from "./source.ts";

/** What only says how an effect fails or answers. */
const AROUND = /^(?:asVoid|orDie)$/;
/** Of `@loft/database/Store`: it has a failure of the database end the fiber. */
const ASK = "ask";

/** A member of a service, as its class has it. The rules see to it that it has a span. */
const isOfService = (declaration: ts.Node): boolean => {
  for (let above = declaration.parent; !ts.isSourceFile(above); above = above.parent) {
    if (ts.isClassDeclaration(above)) {
      return /\bContext\.Service\b/.test(above.heritageClauses?.[0]?.getText(above.getSourceFile()) ?? "");
    }
    if (ts.isFunctionLike(above) && above !== declaration && !ts.isFunctionTypeNode(above)) {
      return false;
    }
  }
  return false;
};

const hasSpan = (declaration: ts.Node): boolean =>
  ts.isPropertySignatureDeclaration(declaration)
    ? isOfService(declaration)
    : ts.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      bodyOfFn(declaration.initializer) !== undefined &&
      ts.isCallExpression(declaration.initializer) &&
      // `Effect.fn("…")(…)`, as `fnUntraced` and `Effect.fn(…)` have none.
      ts.isCallExpression(declaration.initializer.expression);

/** `Effect.sync(…)` and `Effect.succeed(…)`: it asks nobody, and is over at once, unless it runs something by itself. */
const isInMemory = (body: ts.Node): boolean =>
  ts.isCallExpression(body) &&
  /^(?:succeed|sync)$/.test(effectApi(body.expression) ?? "") &&
  !/\bEffect\.run[A-Z]/.test(body.getText(body.getSourceFile()));

/** Whether all that it does is to call another one that has a span. */
const onlyHandsOn = (checker: Checker, body: ts.Node): boolean => {
  if (!ts.isCallExpression(body)) {
    return false;
  }
  const { expression: callee } = body;
  const [only, ...more] = body.arguments;
  const isAround = AROUND.test(effectApi(callee) ?? "") || (ts.isIdentifier(callee) && callee.text === ASK);
  if (isAround) {
    return only !== undefined && more.length === 0 && onlyHandsOn(checker, only);
  }
  const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
  if (!ts.isIdentifier(name)) {
    return false;
  }
  const symbol = checker.getSymbolAtLocation(name);
  const origin =
    symbol !== undefined && (symbol.flags & SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
  const declaration = origin?.valueDeclaration?.resolve();
  return declaration !== undefined && hasSpan(declaration);
};

/** Whether a span of that name is in the package of a file already. */
export type Spans = (file: string, name: string) => boolean;

const packageOf = (file: string): string => /^.*?\/(?:packages|plugins)\/[^/]+/.exec(file)?.[0] ?? "";

export const spansIn = (texts: Iterable<readonly [file: string, text: string]>): Spans => {
  const known = new Set(
    [...texts].flatMap(([file, text]) =>
      isForTests(file)
        ? []
        : Array.from(text.matchAll(/Effect\.fn\(\s*"([^"]+)"/g), ([, name]) => `${packageOf(file)} ${name}`),
    ),
  );
  return (file, name) => known.has(`${packageOf(file)} ${name}`);
};

/**
 * Whether a span of its own would tell nothing: it only hands on to what has one, asks nobody, or its work has one of the
 * same name already.
 */
export const needsNoSpan = (checker: Checker, isThere: boolean, body: ts.Node): boolean =>
  isInMemory(body) || isThere || onlyHandsOn(checker, body);
