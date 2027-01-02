import * as ts from "typescript/ast";
import type { Checker, Symbol as Named } from "typescript/sync";

import type { Names } from "./names.ts";
import { namesIn } from "./names.ts";
import { typedParameters } from "./parameters.ts";
import type { Wanted } from "./parameters.ts";
import { asFn, generatedBy } from "./makers.ts";
import { bodyOfFn, edited, everyNode, isEffect, isInline, isWithin } from "./source.ts";
import type { Edit, Left } from "./source.ts";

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

const planned = (
  service: Service,
  context: { readonly checker: Checker; readonly source: ts.SourceFile; readonly names: Names; readonly ways: Ways },
): Planned => {
  const { call, tag, given } = service;
  const { checker, source, names, ways } = context;
  const text = source.text;
  const left: Array<Left> = [];
  const leave = (what: string, why: string) => {
    left.push({ file: source.fileName, what: `${tag}.${what}`, why });
  };
  const nothing = { edits: [], wanted: [], left, made: new Map<string, string>() };

  const anchor = anchorOf(call);
  if (anchor === undefined) {
    leave("of", "It is no value of its own there, so nothing can be declared before it.");
    return nothing;
  }

  const shape = checker.getContextualType(given);
  const prefix = spanOf(service, source);
  const wanted: Array<Wanted> = [];
  const made = new Map<string, string>();
  const entries: Array<string> = [];
  const declared: Array<string> = [];
  const keys = new Set<string>();
  const used = new Set<string>();
  const [first] = given.properties;
  const shift =
    first === undefined
      ? 0
      : columnOf(source, first) -
        (anchor._tag === "Arrow" ? lineStart(source, anchor.arrow) + 2 : lineStart(source, anchor.statement));
  /** Edits of what is declared there already. */
  const others: Array<Edit> = [];
  let isAfterSpread = false;

  /** One that is declared there already, as a plain function. */
  const look = (key: string, named: Named | undefined) => {
    const declaration = named?.valueDeclaration?.resolve();
    if (
      declaration === undefined ||
      declaration.getSourceFile().fileName !== source.fileName ||
      !ts.isVariableDeclaration(declaration) ||
      !isInline(declaration.initializer)
    ) {
      return;
    }
    const plain = declaration.initializer;
    if (!isEffect(checker.getTypeAtLocation(plain).getCallSignatures()[0]?.getReturnType())) {
      return;
    }
    const member = `${tag}.${key}`;
    if (
      ts.isBlock(plain.body) ||
      plain.typeParameters !== undefined ||
      plain.type !== undefined ||
      ways.get(member) === "plain"
    ) {
      leave(key, PLAIN);
    } else {
      others.push(...asFn(checker, source, `${prefix}.${key}`, plain));
      made.set(declaration.name.getText(source), member);
    }
  };

  for (const [index, property] of given.properties.entries()) {
    const leading = text.slice(property.pos, property.getStart(source));
    const isApart = /\n[^\S\n]*\n/.test(leading);
    const comment = leading.trim();
    const stays = () => {
      entries.push(`${comment === "" ? "" : `\n${comment}\n`}${property.getText(source)}`);
    };

    if (ts.isShorthandPropertyAssignment(property)) {
      look(property.name.getText(source), checker.getShorthandAssignmentValueSymbol(property));
      stays();
      continue;
    }
    if (ts.isSpreadAssignment(property)) {
      isAfterSpread = true;
      leave(`of, …${property.expression.getText(source).slice(0, 40)}`, "Name what is spread.");
      stays();
      continue;
    }
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) {
      leave("of", "Only `key: value` is moved.");
      stays();
      continue;
    }
    const key = property.name.text;
    const value = property.initializer;
    if (ts.isIdentifier(value)) {
      look(key, checker.getSymbolAtLocation(value));
      entries.push(`${comment === "" ? "" : `\n${comment}\n`}${value.text === key ? key : `${key}: ${value.text}`}`);
      continue;
    }

    const isFunction = isInline(value) || bodyOfFn(value) !== undefined;
    if (!isFunction && (!anchor.isFirst || isAfterSpread)) {
      leave(key, "Something before it may have to be worked out first.");
      stays();
      continue;
    }
    if (keys.has(key)) {
      leave(key, "It is there twice.");
      stays();
      continue;
    }
    keys.add(key);

    const isTaken = (name: string) => used.has(name) || names.isTaken(name, anchor.block, property.pos);
    const name = isTaken(key) ? otherName(key, tag) : key;
    if (isTaken(name)) {
      leave(key, `\`${key}\` and \`${name}\` are something else there.`);
      stays();
      continue;
    }

    const member: Named | undefined = shape?.getProperty(key);
    const way = ways.get(`${tag}.${key}`) ?? "parameters";
    const body = isInline(value) ? value : bodyOfFn(value);
    const typed =
      body === undefined || way !== "parameters"
        ? undefined
        : typedParameters({ checker, source, names, tag, member, body });
    wanted.push(...(typed?.wanted ?? []));
    const whole = (body !== undefined && typed === undefined) || (body === undefined && way !== "parameters");

    const generated = isInline(value) ? generatedBy(value.body) : undefined;
    const isGenerated = generated !== undefined && generated.piped.length === 0 && way !== "plain";
    const inner = [...(typed?.edits ?? []), ...movedQueries(source, value, isGenerated ? shift + 2 : shift)];
    let written = edited(text, inner, value.getStart(source), value.end);
    if (isInline(value)) {
      const [signature] = checker.getTypeAtLocation(value).getCallSignatures();
      if (isEffect(signature?.getReturnType())) {
        if (way === "plain" || ts.isBlock(value.body) || value.typeParameters !== undefined) {
          leave(key, PLAIN);
        } else {
          const edits = [...inner, ...asFn(checker, source, `${prefix}.${key}`, value)];
          written = isGenerated
            ? edited(text, edits, value.getStart(source), value.end)
            : `Effect.fn("${prefix}.${key}")(${written})`;
        }
      }
    }

    used.add(name);
    made.set(name, `${tag}.${key}`);
    entries.push(name === key ? key : `${key}: ${name}`);
    declared.push(
      `${index > 0 && (isApart || written.includes("\n") || declared.at(-1)?.includes("\n")) ? "\n" : ""}${
        comment === "" ? "" : `${comment}\n`
      }const ${name}${whole ? `: ${tag}["Service"]["${key}"]` : ""} = ${written};`,
    );
  }

  if (declared.length === 0) {
    return { edits: others, wanted, left, made };
  }

  const last = given.properties.at(-1);
  const after = text
    .slice(last?.end ?? given.pos, given.end - 1)
    .replace(/^\s*,/, "")
    .trim();
  const object = `{ ${entries.join(", ")}${after === "" ? "" : `,\n${after}\n`} }`;
  const inPlace = { from: given.getStart(source), to: given.end, text: object };
  const members = declared.join("\n");
  if (anchor._tag === "Arrow") {
    const { body } = anchor.arrow;
    return {
      edits: [
        { from: body.getStart(source), to: body.getStart(source), text: `{\n${members}\n\nreturn ` },
        inPlace,
        ...others,
        { from: body.end, to: body.end, text: ";\n}" },
      ],
      wanted,
      left,
      made,
    };
  }
  // Behind what stands on the line of the statement before, and before what is said of this one.
  const lead = text.slice(anchor.statement.pos, anchor.statement.getStart(source));
  const at = anchor.statement.pos + Math.max(lead.indexOf("\n"), 0);
  return { edits: [{ from: at, to: at, text: `\n\n${members}\n` }, inPlace, ...others], wanted, left, made };
};

/** Takes the members out of `X.of({ … })`, each as a `const` before it. */
export const planMembers = (checker: Checker, source: ts.SourceFile, ways: Ways): Planned => {
  const services = servicesIn(checker, source);
  const names = namesIn(source);
  // One that has another one in it comes in the next round.
  const plans = services
    .filter(({ call }) => services.every((other) => other.call === call || !isWithin(other.call, call)))
    .map((service) => planned(service, { checker, source, names, ways }));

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
