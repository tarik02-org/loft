import * as ts from "typescript/ast";
import type { Checker, Symbol as Named, Type } from "typescript/sync";

import type { Names } from "./names.ts";
import { namesIn } from "./names.ts";
import { typedParameters } from "./parameters.ts";
import type { Wanted } from "./parameters.ts";
import { needsNoSpan } from "./handing.ts";
import type { Spans } from "./handing.ts";
import { asFn, asUntraced, generatedBy } from "./makers.ts";
import { bodyOfFn, edited, everyNode, isEffect, isInline, isWithin } from "./source.ts";
import type { Edit, Inline, Left } from "./source.ts";

/**
 * How a member is written. Each is tried once the one before did not pass the types: with types at its parameters, with
 * the type that the service has for it, and as a plain function with that.
 */
export const WAYS = ["parameters", "whole", "plain"] as const;
export type Way = (typeof WAYS)[number];

const PLAIN = "It answers with an effect, and is no `Effect.fn`.";

/** By `ThreadStore.choose`. */
export type Ways = ReadonlyMap<string, Way>;

export interface Planned {
  readonly edits: ReadonlyArray<Edit>;
  readonly wanted: ReadonlyArray<Wanted>;
  readonly left: ReadonlyArray<Left>;
  /** The names that the members got, each with its `ThreadStore.choose`. */
  readonly made: ReadonlyMap<string, string>;
}

interface Service {
  readonly call: ts.CallExpression;
  readonly tag: string;
  readonly given: ts.ObjectLiteralExpression;
}

/** `X.of({ … })` of a class that is a `Context.Service`. Groups of RPC, schemas and clusters have an `of` too. */
const servicesIn = (checker: Checker, source: ts.SourceFile): ReadonlyArray<Service> => {
  const found: Array<Service> = [];
  everyNode(source, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
      return;
    }
    const { expression: tag, name } = node.expression;
    const [given] = node.arguments;
    const isNamed = ts.isIdentifier(tag) || (ts.isPropertyAccessExpression(tag) && ts.isIdentifier(tag.expression));
    if (name.text === "of" && isNamed && given !== undefined && ts.isObjectLiteralExpression(given)) {
      const type = checker.getTypeAtLocation(tag);
      if (type.getProperty("Service") !== undefined && type.getProperty("key") !== undefined) {
        found.push({ call: node, tag: tag.getText(source), given });
      }
    }
  });
  return found;
};

type Anchor =
  | { readonly _tag: "Statement"; readonly statement: ts.Statement; readonly block: ts.Node; readonly isFirst: boolean }
  | { readonly _tag: "Arrow"; readonly arrow: ts.ArrowFunction; readonly block: ts.Node; readonly isFirst: boolean };

/** Before what the members are declared. `isFirst` is whether nothing else is worked out before them there. */
const anchorOf = (call: ts.CallExpression): Anchor | undefined => {
  let node: ts.Node = call;
  for (let above = node.parent; ; node = above, above = above.parent) {
    if (ts.isArrowFunction(above)) {
      return above.body === node ? { _tag: "Arrow", arrow: above, block: above, isFirst: node === call } : undefined;
    }
    if (ts.isStatement(above) && !ts.isBlock(above)) {
      const isFirst =
        (ts.isReturnStatement(above) && above.expression === call) ||
        (ts.isVariableStatement(above) && above.declarationList.declarations[0]?.initializer === call);
      return ts.isBlock(above.parent) || ts.isSourceFile(above.parent)
        ? { _tag: "Statement", statement: above, block: above.parent, isFirst }
        : undefined;
    }
    if (
      ts.isClassDeclaration(above) ||
      ts.isClassExpression(above) ||
      ts.isFunctionLike(above) ||
      ts.isSourceFile(above)
    ) {
      return undefined;
    }
  }
};

/** `LeaveNotes` of `Effect.fn("LeaveNotes.ofThread")`, where the spans that are there go by another name. */
const spanOf = ({ given, tag }: Service, source: ts.SourceFile): string => {
  const own = /Effect\.fn\("(\w+)\.\w+"/.exec(given.getText(source));
  return own?.[1] ?? tag.slice(tag.lastIndexOf(".") + 1);
};

/** `chooseInStore` for the `choose` of a `ThreadStore`. */
const otherName = (key: string, tag: string): string => `${key}In${/[A-Z][a-z0-9]*$/.exec(tag)?.[0] ?? tag}`;

const columnOf = (source: ts.SourceFile, node: ts.Node): number =>
  source.getLineAndCharacterOfPosition(node.getStart(source)).character;
const lineStart = (source: ts.SourceFile, node: ts.Node): number => {
  const at = node.getStart(source);
  const line = source.text.slice(source.text.lastIndexOf("\n", at - 1) + 1);
  return line.length - line.trimStart().length;
};

/** How far the members come out with their place before the service. */
const shiftOf = (source: ts.SourceFile, { properties: [first] }: ts.ObjectLiteralExpression, anchor: Anchor): number =>
  first === undefined
    ? 0
    : columnOf(source, first) -
      (anchor._tag === "Arrow" ? lineStart(source, anchor.arrow) + 2 : lineStart(source, anchor.statement));

/** Statements of SQL move with what they stand in, which the formatter leaves to us. Spaces mean nothing in them. */
const movedQueries = (source: ts.SourceFile, value: ts.Node, shift: number): ReadonlyArray<Edit> => {
  if (shift <= 0) {
    return [];
  }
  const edits = new Map<number, Edit>();
  everyNode(value, (node) => {
    if (!ts.isTaggedTemplateExpression(node) || node.tag.getText(source) !== "sql") {
      return;
    }
    const parts = ts.isTemplateExpression(node.template)
      ? [node.template.head, ...node.template.templateSpans.map(({ literal }) => literal)]
      : [node.template];
    for (const part of parts) {
      const at = part.getStart(source);
      for (const { index } of source.text.slice(at, part.end).matchAll(new RegExp(`\\n {${shift}}`, "g"))) {
        edits.set(at + index, { from: at + index + 1, to: at + index + 1 + shift, text: "" });
      }
    }
  });
  return [...edits.values()];
};

interface Context {
  readonly checker: Checker;
  readonly source: ts.SourceFile;
  readonly names: Names;
  readonly ways: Ways;
  readonly spans: Spans;
}

const answersWithEffect = (checker: Checker, body: Inline): boolean =>
  isEffect(checker.getTypeAtLocation(body).getCallSignatures()[0]?.getReturnType());

/** Whether it ends with a span of its own, which would be there twice in an `Effect.fn`. */
const hasSpan = (source: ts.SourceFile, body: ts.Node): boolean => {
  const last = ts.isCallExpression(body) ? body.arguments.at(-1) : undefined;
  return last !== undefined && last.getText(source).startsWith("Effect.withSpan(");
};

interface Written {
  /** What comes behind `const change`. */
  readonly text: string;
  readonly wanted: ReadonlyArray<Wanted>;
  /** Whether it answers with an effect, and could be made no `Effect.fn`. */
  readonly isPlain: boolean;
}

/** One member as it is declared, in the way that is its turn. */
const written = (
  { checker, source, names, ways, spans }: Context,
  {
    tag,
    span,
    shape,
    shift,
  }: { readonly tag: string; readonly span: string; readonly shape: Type | undefined; readonly shift: number },
  key: string,
  value: ts.Expression,
): Written => {
  const way = ways.get(`${tag}.${key}`) ?? "parameters";
  const body = isInline(value) ? value : bodyOfFn(value);
  const typed =
    body !== undefined && way === "parameters"
      ? typedParameters({ checker, source, names, tag, member: shape?.getProperty(key), body })
      : undefined;
  const isWhole = body === undefined ? way !== "parameters" : typed === undefined;
  const as = (text: string, isPlain = false): Written => ({
    text: `${isWhole ? `: ${tag}["Service"]["${key}"]` : ""} = ${text}`,
    wanted: typed?.wanted ?? [],
    isPlain,
  });
  const moved = (by: number, more: ReadonlyArray<Edit> = []) =>
    edited(
      source.text,
      [...(typed?.edits ?? []), ...movedQueries(source, value, by), ...more],
      value.getStart(source),
      value.end,
    );

  if (!isInline(value) || !answersWithEffect(checker, value)) {
    return as(moved(shift));
  }
  if (way === "plain" || ts.isBlock(value.body) || value.typeParameters !== undefined || hasSpan(source, value.body)) {
    return as(moved(shift), true);
  }
  const name = `${span}.${key}`;
  if (needsNoSpan(checker, spans(source.fileName, name), value.body)) {
    return as(moved(shift, asUntraced(source, value)));
  }
  // What is in `(id) => Effect.gen(function* () { … })` comes out by one step more.
  return generatedBy(value.body)?.piped.length === 0
    ? as(moved(shift + 2, asFn(checker, source, name, value)))
    : as(`Effect.fn("${name}")(${moved(shift)})`);
};

/** For one that is declared already, but as a plain function. Nothing if it is well as it is. */
const declaredAs = (
  { checker, source, ways, spans }: Context,
  member: string,
  span: string,
  named: Named | undefined,
) => {
  const declaration = named?.valueDeclaration?.resolve();
  if (
    declaration === undefined ||
    declaration.getSourceFile().fileName !== source.fileName ||
    !ts.isVariableDeclaration(declaration) ||
    !isInline(declaration.initializer) ||
    !answersWithEffect(checker, declaration.initializer)
  ) {
    return undefined;
  }
  const plain = declaration.initializer;
  const isLeft =
    ts.isBlock(plain.body) ||
    hasSpan(source, plain.body) ||
    plain.typeParameters !== undefined ||
    plain.type !== undefined ||
    ways.get(member) === "plain";
  const edits = needsNoSpan(checker, spans(source.fileName, span), plain.body)
    ? asUntraced(source, plain)
    : asFn(checker, source, span, plain);
  return { name: declaration.name.getText(source), edits: isLeft ? [] : edits, isLeft };
};

/** Puts the members before the service, and their names into it. */
const placed = (
  source: ts.SourceFile,
  { given }: Service,
  anchor: Anchor,
  members: string,
  entries: ReadonlyArray<string>,
) => {
  const last = given.properties.at(-1);
  const after = source.text
    .slice(last?.end ?? given.pos, given.end - 1)
    .replace(/^\s*,/, "")
    .trim();
  const object = {
    from: given.getStart(source),
    to: given.end,
    text: `{ ${entries.join(", ")}${after === "" ? "" : `,\n${after}\n`} }`,
  };
  if (anchor._tag === "Arrow") {
    const { body } = anchor.arrow;
    const start = body.getStart(source);
    return [
      { from: start, to: start, text: `{\n${members}\n\nreturn ` },
      object,
      { from: body.end, to: body.end, text: ";\n}" },
    ];
  }
  // Behind what stands on the line of the statement before, and before what is said of this one.
  const { statement } = anchor;
  const lead = source.text.slice(statement.pos, statement.getStart(source));
  const at = statement.pos + Math.max(lead.indexOf("\n"), 0);
  return [{ from: at, to: at, text: `\n\n${members}\n` }, object];
};

const planned = (service: Service, context: Context): Planned => {
  const { call, tag, given } = service;
  const { checker, source, names } = context;
  const left: Array<Left> = [];
  const leave = (what: string, why: string) => {
    left.push({ file: source.fileName, what: `${tag}.${what}`, why });
  };

  const anchor = anchorOf(call);
  if (anchor === undefined) {
    leave("of", "It is no value of its own there, so nothing can be declared before it.");
    return { edits: [], wanted: [], left, made: new Map() };
  }

  const span = spanOf(service, source);
  const at = { tag, span, shape: checker.getContextualType(given), shift: shiftOf(source, given, anchor) };
  const edits: Array<Edit> = [];
  const wanted: Array<Wanted> = [];
  const made = new Map<string, string>();
  const entries: Array<string> = [];
  const members: Array<string> = [];
  let isAfterSpread = false;

  /** Why a member stays where it is. */
  const whyNot = (key: string, value: ts.Expression): string | undefined =>
    !isInline(value) && bodyOfFn(value) === undefined && (!anchor.isFirst || isAfterSpread)
      ? "Something before it may have to be worked out first."
      : [...made.values()].includes(`${tag}.${key}`)
        ? "It is there twice."
        : undefined;

  for (const property of given.properties) {
    const leading = source.text.slice(property.pos, property.getStart(source));
    const comment = leading.trim();
    const keep = (text = property.getText(source)) => {
      entries.push(comment === "" ? text : `\n${comment}\n${text}`);
    };

    const isShort = ts.isShorthandPropertyAssignment(property);
    if (isShort || (ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer))) {
      const key = property.name.getText(source);
      const value = isShort
        ? checker.getShorthandAssignmentValueSymbol(property)
        : checker.getSymbolAtLocation(property.initializer);
      const known = declaredAs(context, `${tag}.${key}`, `${span}.${key}`, value);
      if (known !== undefined) {
        edits.push(...known.edits);
        made.set(known.name, `${tag}.${key}`);
        if (known.isLeft) {
          leave(key, PLAIN);
        }
      }
      keep(!isShort && property.initializer.getText(source) === key ? key : undefined);
      continue;
    }
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) {
      if (ts.isSpreadAssignment(property)) {
        isAfterSpread = true;
        leave(`of, …${property.expression.getText(source).slice(0, 40)}`, "Name what is spread.");
      } else {
        leave("of", "Only `key: value` is moved.");
      }
      keep();
      continue;
    }

    const key = property.name.text;
    const value = property.initializer;
    const isTaken = (one: string) => made.has(one) || names.isTaken(one, anchor.block, property.pos);
    const name = isTaken(key) ? otherName(key, tag) : key;
    const why =
      whyNot(key, value) ?? (isTaken(name) ? `\`${key}\` and \`${name}\` are something else there.` : undefined);
    if (why !== undefined) {
      leave(key, why);
      keep();
      continue;
    }

    const one = written(context, at, key, value);
    if (one.isPlain) {
      leave(key, PLAIN);
    }
    wanted.push(...one.wanted);
    made.set(name, `${tag}.${key}`);
    entries.push(name === key ? key : `${key}: ${name}`);
    const before = members.at(-1);
    const isApart =
      before !== undefined && (/\n[^\S\n]*\n/.test(leading) || one.text.includes("\n") || before.includes("\n"));
    members.push(`${isApart ? "\n" : ""}${comment === "" ? "" : `${comment}\n`}const ${name}${one.text};`);
  }

  return {
    edits: [...edits, ...(members.length === 0 ? [] : placed(source, service, anchor, members.join("\n"), entries))],
    wanted,
    left,
    made,
  };
};

/** Takes the members out of `X.of({ … })`, each as a `const` before it. */
export const planMembers = (checker: Checker, source: ts.SourceFile, ways: Ways, spans: Spans): Planned => {
  const services = servicesIn(checker, source);
  const names = namesIn(source);
  // One that has another one in it comes in the next round.
  const plans = services
    .filter(({ call }) => services.every((other) => other.call === call || !isWithin(other.call, call)))
    .map((service) => planned(service, { checker, source, names, ways, spans }));

  return {
    edits: plans.flatMap(({ edits }) => edits),
    wanted: plans.flatMap(({ wanted }) => wanted),
    left: plans.flatMap(({ left }) => left),
    made: new Map(plans.flatMap(({ made }) => Array.from(made))),
  };
};

/** With the types that are wanted from other files, beside what is taken from there already. */
export const importing = (source: ts.SourceFile, wanted: ReadonlyArray<Wanted>): ReadonlyArray<Edit> => {
  const byPlace = Map.groupBy(wanted, ({ from }) => from);
  const imports = source.statements.filter((one) => ts.isImportDeclaration(one));
  return [...byPlace].map(([from, all]) => {
    const names = [...new Set(all.map(({ name }) => name))].toSorted();
    const same = imports.filter(
      ({ moduleSpecifier }) => ts.isStringLiteral(moduleSpecifier) && moduleSpecifier.text === from,
    );
    for (const { importClause } of same) {
      const bindings = importClause?.namedBindings;
      if (importClause === undefined || bindings === undefined || !ts.isNamedImports(bindings)) {
        continue;
      }
      const isOfTypes = ts.isTypeOnlyImportDeclaration(importClause);
      const last = bindings.elements.at(-1);
      // `import { a, type B }` takes another one in the same way.
      if (last !== undefined && (isOfTypes || bindings.elements.some(({ isTypeOnly }) => isTypeOnly))) {
        return {
          from: last.end,
          to: last.end,
          text: names.map((name) => (isOfTypes ? `, ${name}` : `, type ${name}`)).join(""),
        };
      }
    }
    const alike = ({ moduleSpecifier }: ts.ImportDeclaration) => {
      const other = ts.isStringLiteral(moduleSpecifier) ? moduleSpecifier.text : "";
      let count = 0;
      while (count < from.length && other[count] === from[count]) {
        count += 1;
      }
      return count;
    };
    const most = Math.max(...imports.map(alike));
    const beside = same.at(-1) ?? imports.findLast((one) => alike(one) === most);
    const at = beside?.end ?? 0;
    return { from: at, to: at, text: `\nimport type { ${names.join(", ")} } from "${from}";` };
  });
};
