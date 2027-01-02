import * as ts from "typescript/ast";
import type { Type } from "typescript/sync";

/** What stands in a file from one place to another becomes this text. */
export interface Edit {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

/** What is for a person to change, and why. */
export interface Left {
  readonly file: string;
  /** A maker, or a member as `ThreadStore.choose`. */
  readonly what: string;
  readonly why: string;
}

/** Edits that do not overlap. What is only put in comes before what takes the place of the text behind it. */
export const edited = (text: string, edits: ReadonlyArray<Edit>, from = 0, to = text.length): string => {
  let at = from;
  let made = "";
  for (const edit of edits.toSorted((one, other) => one.from - other.from || one.to - other.to)) {
    made += text.slice(at, edit.from) + edit.text;
    at = edit.to;
  }
  return made + text.slice(at, to);
};

/** Each node in it, and itself, from the outside in. */
export const everyNode = (root: ts.Node, look: (node: ts.Node) => void): void => {
  const visit = (node: ts.Node): void => {
    look(node);
    node.forEachChild(visit);
  };
  visit(root);
};

export const isWithin = (node: ts.Node, outer: ts.Node): boolean => node.pos >= outer.pos && node.end <= outer.end;

/** `gen` of `Effect.gen`, also where it is called. */
export const effectApi = (node: ts.Node): string | undefined =>
  ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Effect"
    ? node.name.text
    : undefined;

export type Inline = ts.ArrowFunction | ts.FunctionExpression;
export const isInline = (node: ts.Node | undefined): node is Inline =>
  node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

/** The function that `Effect.fn("…")(function* …)`, `Effect.fn(…)` or `Effect.fnUntraced(…)` makes another one of. */
export const bodyOfFn = (node: ts.Node): Inline | undefined => {
  if (!ts.isCallExpression(node)) {
    return undefined;
  }
  const made = ts.isCallExpression(node.expression) ? node.expression.expression : node.expression;
  const api = effectApi(made);
  const [body] = node.arguments;
  return (api === "fn" || api === "fnUntraced") && isInline(body) ? body : undefined;
};

export const isEffect = (type: Type | undefined): boolean => type?.getProperty("~effect/Effect") !== undefined;

/** Where a file is that a project knows by the types that were made of it. */
export const sourceOf = (path: string): string => path.replace("/dist/types/", "/").replace(/\.d\.ts$/, ".ts");

/** What is only for tests, as lint has it: it may be written in the short form, and only calls makers as all do. */
export const isForTests = (file: string): boolean =>
  /\/(?:packages|plugins)\/[^/]+\/(?:test|src\/testing)\/|\.test\.tsx?$|\/[A-Z]\w*Test\.ts$/.test(file);
