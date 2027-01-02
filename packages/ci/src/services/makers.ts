import * as ts from "typescript/ast";
import { SymbolFlags } from "typescript/sync";
import type { Checker, Signature } from "typescript/sync";

import { bodyOfFn, effectApi, everyNode, isEffect, isInline, sourceOf } from "./source.ts";
import type { Edit, Inline, Left } from "./source.ts";

/** What of `Effect` answers with no effect. */
const NO_EFFECT = /^(?:fn|fnUntraced|run\w*|is[A-Z]\w*|context\w*With)$/;

/** Whether it is an effect by what is written there: `Effect.map(…)`, or something with `.pipe(…, Effect.map(…))`. */
const isVisiblyEffect = (node: ts.Node): boolean => {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  const api = effectApi(node.expression);
  if (api !== undefined) {
    return !NO_EFFECT.test(api);
  }
  if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "pipe") {
    return false;
  }
  const last = node.arguments.at(-1);
  return last === undefined || ts.isIdentifier(last)
    ? isVisiblyEffect(node.expression.expression)
    : effectApi(last) !== undefined || isVisiblyEffect(last);
};

type Maker = ts.VariableDeclaration & { readonly name: ts.Identifier; readonly initializer: ts.Expression };

const isMaker = (node: ts.Node): node is Maker =>
  ts.isVariableDeclaration(node) &&
  ts.isIdentifier(node.name) &&
  /^make(?:[A-Z]|$)/.test(node.name.text) &&
  node.initializer !== undefined &&
  (isVisiblyEffect(node.initializer) ||
    (isInline(node.initializer) && !ts.isBlock(node.initializer.body) && isVisiblyEffect(node.initializer.body)));

interface Generated {
  readonly call: ts.CallExpression;
  readonly body: ts.FunctionExpression;
  readonly piped: ReadonlyArray<ts.CallExpression>;
}

/** `Effect.gen(function* () { … })`, with each `.pipe(…)` behind it. */
export const generatedBy = (node: ts.Node): Generated | undefined => {
  if (!ts.isCallExpression(node)) {
    return undefined;
  }
  const [body] = node.arguments;
  if (effectApi(node.expression) === "gen") {
    return node.arguments.length === 1 && body !== undefined && ts.isFunctionExpression(body)
      ? { call: node, body, piped: [] }
      : undefined;
  }
  if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "pipe") {
    return undefined;
  }
  const inner = generatedBy(node.expression.expression);
  return inner === undefined || node.arguments.some((one) => ts.isSpreadElement(one))
    ? undefined
    : { ...inner, piped: [...inner.piped, node] };
};

/** Puts a function in the place of the effect that it makes. Only what stands around its parts is written anew. */
export const asFn = (
  checker: Checker,
  source: ts.SourceFile,
  name: string,
  made: ts.Expression,
): ReadonlyArray<Edit> => {
  const start = made.getStart(source);
  const begin = `Effect.fn("${name}")(`;
  const inline = isInline(made) ? made : undefined;
  const generated = generatedBy(inline === undefined ? made : inline.body);

  if (generated !== undefined) {
    const { call, body, piped } = generated;
    return [
      ...(inline === undefined || !ts.isArrowFunction(inline)
        ? [{ from: start, to: body.getStart(source), text: begin }]
        : [
            { from: start, to: start, text: `${begin}function* ` },
            { from: inline.equalsGreaterThanToken.pos, to: body.body.getStart(source), text: " " },
          ]),
      ...piped.map((pipe, index) => ({
        from: index === 0 ? body.end : (piped[index - 1]?.arguments.end ?? pipe.pos),
        to: pipe.arguments[0]?.getStart(source) ?? pipe.end - 1,
        text: ", ",
      })),
      ...(piped.length === 0 ? [{ from: body.end, to: call.end, text: ")" }] : []),
    ];
  }

  // `Effect.map(Sql, (sql) => { … })`
  if (ts.isCallExpression(made) && effectApi(made.expression) === "map" && made.arguments.length === 2) {
    const [from, then] = made.arguments;
    if (
      from !== undefined &&
      then !== undefined &&
      ts.isArrowFunction(then) &&
      then.parameters.length === 1 &&
      then.type === undefined &&
      !isEffect(checker.getTypeAtLocation(then).getCallSignatures()[0]?.getReturnType())
    ) {
      const [parameter] = then.parameters;
      const { body } = then;
      const isBlock = ts.isBlock(body);
      const inner = isBlock ? body.getStart(source) + 1 : body.getStart(source);
      const comment = source.text.slice(body.pos, body.getStart(source)).trim();
      const said = comment === "" ? "" : `\n${comment}\n`;
      const given = parameter?.name.getText(source) ?? "_";
      return [
        { from: start, to: from.getStart(source), text: `${begin}function* () {\nconst ${given} = yield* ` },
        { from: from.end, to: inner, text: isBlock ? `;${said}` : `;\n${said}\nreturn ` },
        { from: body.end, to: made.end, text: isBlock ? ")" : ";\n})" },
      ];
    }
  }

  return [
    { from: start, to: start, text: inline === undefined ? `${begin}() => ` : begin },
    { from: made.end, to: made.end, text: ")" },
  ];
};

/** `(id) => store.get(id)`, without a span. */
export const asUntraced = (source: ts.SourceFile, made: Inline): ReadonlyArray<Edit> => {
  if (!ts.isArrowFunction(made)) {
    return [];
  }
  const start = made.getStart(source);
  return [
    { from: start, to: start, text: "Effect.fnUntraced(function* " },
    { from: made.equalsGreaterThanToken.pos, to: made.body.getStart(source), text: " { return yield* " },
    { from: made.end, to: made.end, text: "; })" },
  ];
};

export interface Changed {
  readonly name: string;
  readonly declaration: Maker;
  readonly isExported: boolean;
  /** Whether it was an effect, and not a function that answers with one. */
  readonly isCalledNow: boolean;
}

/** All `const make… = Effect.gen(…)` of a file, and those that a person has to look at. */
export const makersIn = (source: ts.SourceFile) => {
  const makers: Array<Changed> = [];
  const left: Array<Left> = [];
  everyNode(source, (node) => {
    if (!isMaker(node) || bodyOfFn(node.initializer) !== undefined) {
      return;
    }
    const leave = (why: string) => {
      left.push({ file: source.fileName, what: node.name.text, why });
    };
    const made = node.initializer;
    const generated = generatedBy(isInline(made) ? made.body : made);
    if (node.type !== undefined || (isInline(made) && made.type !== undefined)) {
      leave("Its type is written down, and would be another one.");
    } else if (isInline(made) && (generated?.piped.length ?? 0) > 0) {
      leave("What it goes through may need its parameters.");
    } else {
      const statement = node.parent.parent;
      makers.push({
        name: node.name.text,
        declaration: node,
        isCalledNow: !isInline(made),
        isExported:
          ts.isVariableStatement(statement) &&
          (statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) ?? false),
      });
    }
  });
  return { makers, left };
};

export const editsOfMaker = (
  checker: Checker,
  source: ts.SourceFile,
  { name, declaration }: Changed,
): ReadonlyArray<Edit> => asFn(checker, source, name, declaration.initializer);

/** Where a name was declared, as `file#name`, also where it came over other files. */
const declaredAt = (checker: Checker, node: ts.Node): string | undefined => {
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
  const origin =
    symbol !== undefined && (symbol.flags & SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
  const declaration = origin?.valueDeclaration;
  return declaration === undefined ? undefined : `${sourceOf(declaration.path)}#${origin?.name}`;
};

/** `makeStore` was an effect, and is a function that answers with it: so it is called wherever it was named. */
export const callsOf = (
  checker: Checker,
  source: ts.SourceFile,
  /** As `file#name`. */
  makers: ReadonlySet<string>,
): ReadonlyArray<Edit> => {
  const words = new Set([...makers].map((one) => one.slice(one.indexOf("#") + 1)));
  const edits: Array<Edit> = [];
  everyNode(source, (node) => {
    if (!ts.isIdentifier(node) || !words.has(node.text)) {
      return;
    }
    const { parent } = node;
    // In a file that was written anew for it already.
    const isCalled =
      (ts.isCallExpression(parent) && parent.expression === node) ||
      (ts.isTypeQueryNode(parent) && parent.parent.getText(source).startsWith("ReturnType<"));
    if (
      isCalled ||
      ts.isImportSpecifier(parent) ||
      ts.isExportSpecifier(parent) ||
      (ts.isVariableDeclaration(parent) && parent.name === node) ||
      !makers.has(declaredAt(checker, node) ?? "")
    ) {
      return;
    }
    if (ts.isShorthandPropertyAssignment(parent)) {
      edits.push({ from: node.end, to: node.end, text: `: ${node.text}()` });
    } else if (ts.isTypeQueryNode(parent) || ts.isQualifiedName(parent)) {
      const query = ts.isQualifiedName(parent) ? parent.parent : parent;
      edits.push(
        { from: query.getStart(source), to: query.getStart(source), text: "ReturnType<" },
        { from: query.end, to: query.end, text: ">" },
      );
    } else {
      edits.push({ from: node.end, to: node.end, text: "()" });
    }
  });
  return edits;
};

/** Where only an effect can stand: a function there is a maker that was one as this was written. */
const isMeantAsEffect = ({ parent }: ts.Identifier, node: ts.Identifier): boolean =>
  ts.isYieldExpression(parent) ||
  (ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === "pipe") ||
  (ts.isCallExpression(parent) &&
    parent.expression !== node &&
    /^(?:Effect|Layer)\./.test(parent.expression.getText()));

/** `() => …`, and `(...args: []) => …` as `Effect.fn` has it. */
const takesNothing = (checker: Checker, signature: Signature): boolean =>
  signature.getParameters().every((one) => checker.typeToString(checker.getTypeOfSymbol(one)) === "[]");

/** Calls makers that are functions already, in a file that comes from before that. */
export const lateCallsOf = (checker: Checker, source: ts.SourceFile): ReadonlyArray<Edit> => {
  const edits: Array<Edit> = [];
  everyNode(source, (node) => {
    if (!ts.isIdentifier(node) || !/^make(?:[A-Z]|$)/.test(node.text) || !isMeantAsEffect(node, node)) {
      return;
    }
    const symbol = checker.getSymbolAtLocation(node);
    const origin =
      symbol !== undefined && (symbol.flags & SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
    const [signature] = origin === undefined ? [] : checker.getTypeOfSymbol(origin).getCallSignatures();
    if (signature !== undefined && takesNothing(checker, signature) && isEffect(signature.getReturnType())) {
      edits.push({ from: node.end, to: node.end, text: "()" });
    }
  });
  return edits;
};
