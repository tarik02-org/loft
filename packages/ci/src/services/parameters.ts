import * as ts from "typescript/ast";
import type { Checker, Symbol as Named } from "typescript/sync";

import type { Names } from "./names.ts";
import { everyNode } from "./source.ts";
import type { Edit, Inline } from "./source.ts";

/** A longer type, and one that is written out, is read better where the service has it. */
const LONGEST = 60;

/** A type that a file has to take from another one. */
export interface Wanted {
  readonly name: string;
  readonly from: string;
}

export interface Typed {
  readonly edits: ReadonlyArray<Edit>;
  readonly wanted: ReadonlyArray<Wanted>;
}

interface Taken {
  readonly from: string;
  /** What it is called where it comes from. Nothing if it is all of a module. */
  readonly name: string | undefined;
}

const takenBy = (source: ts.SourceFile): ReadonlyMap<string, Taken> => {
  const taken = new Map<string, Taken>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const from = statement.moduleSpecifier.text;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined) {
      continue;
    }
    if (ts.isNamespaceImport(bindings)) {
      taken.set(bindings.name.text, { from, name: undefined });
    } else {
      for (const { name, propertyName } of bindings.elements) {
        taken.set(name.text, { from, name: propertyName?.text ?? name.text });
      }
    }
  }
  return taken;
};

/** The names that a type begins with: `Exclude` and `ThreadState` of `Exclude<ThreadState, "failed">`. */
const namesOfType = (type: ts.TypeNode): ReadonlyArray<string> => {
  const names = new Set<string>();
  const first = (node: ts.EntityName): string => (ts.isIdentifier(node) ? node.text : first(node.left));
  everyNode(type, (node) => {
    if (ts.isTypeReferenceNode(node)) {
      names.add(first(node.typeName));
    } else if (ts.isTypeQueryNode(node) && !ts.isImportTypeNode(node.exprName)) {
      names.add(first(node.exprName));
    }
  });
  return [...names];
};

const isExported = (source: ts.SourceFile, name: string): boolean | undefined => {
  for (const statement of source.statements) {
    if (
      (ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) ?? false;
    }
  }
  return undefined;
};

/** The same place, as it is called from the file that has the service. */
const placeFrom = (ofService: string, from: string): string | undefined => {
  if (!from.startsWith(".")) {
    return from.startsWith("#") && !ofService.startsWith(".") ? undefined : from;
  }
  if (!ofService.startsWith(".")) {
    return undefined;
  }
  const at = new URL(from, new URL(ofService, "file:///a/b/c/d/e/f/g/h/i/j/"));
  const steps = at.pathname.split("/").slice(1);
  const here = "abcdefghij".split("");
  let same = 0;
  while (steps[same] === here[same] && same < here.length) {
    same += 1;
  }
  const up = here.length - same;
  return `${up === 0 ? "./" : "../".repeat(up)}${steps.slice(same).join("/")}`;
};

/**
 * Writes down the types of parameters that were known from the service around them. Nothing if that takes more than a
 * name: the function then gets its whole type from the service.
 */
export const typedParameters = (options: {
  readonly checker: Checker;
  readonly source: ts.SourceFile;
  readonly names: Names;
  /** Of the service, such as `ThreadStore`. */
  readonly tag: string;
  readonly member: Named | undefined;
  readonly body: Inline;
}): Typed | undefined => {
  const { checker, source, names, tag, member, body } = options;
  const untyped = body.parameters.filter(
    (one) => one.type === undefined && !(ts.isIdentifier(one.name) && one.name.text === "this"),
  );
  if (untyped.length === 0) {
    return { edits: [], wanted: [] };
  }
  if (member === undefined) {
    return undefined;
  }
  const signatures = checker.getTypeOfSymbol(member).getCallSignatures();
  const declaration = signatures.length === 1 ? signatures[0]?.declaration?.resolve() : undefined;
  if (
    declaration === undefined ||
    !(
      ts.isFunctionTypeNode(declaration) ||
      ts.isMethodSignatureDeclaration(declaration) ||
      ts.isArrowFunction(declaration)
    ) ||
    (declaration.typeParameters?.length ?? 0) > 0
  ) {
    return undefined;
  }

  const ofService = declaration.getSourceFile();
  const takenThere = takenBy(ofService);
  const takenHere = takenBy(source);
  const edits: Array<Edit> = [];
  const wanted = new Map<string, Wanted>();

  for (const [index, parameter] of body.parameters.entries()) {
    if (!untyped.includes(parameter)) {
      continue;
    }
    const known = declaration.parameters[index];
    if (known?.type === undefined || parameter.dotDotDotToken !== undefined || known.dotDotDotToken !== undefined) {
      return undefined;
    }
    const type = known.type.getText(ofService).replaceAll(/\s+/g, " ");
    if (type.length > LONGEST || type.includes("{") || type.includes("import(")) {
      return undefined;
    }

    for (const name of namesOfType(known.type)) {
      const there = takenThere.get(name);
      const here = takenHere.get(name);
      const exported = isExported(ofService, name);
      if (there === undefined && exported === undefined) {
        // One of the language, unless it is a type parameter or a value.
        if (names.isKnown(name) || !/^(?:[A-Z]\w+)$/.test(name)) {
          return undefined;
        }
        continue;
      }
      const ofTag = takenHere.get(tag)?.from;
      const isHere = ofService.fileName === source.fileName;
      if (isHere) {
        continue;
      }
      if (ofTag === undefined || there?.name === undefined ? exported !== true : there.name !== name) {
        return undefined;
      }
      const from = ofTag === undefined ? undefined : there === undefined ? ofTag : placeFrom(ofTag, there.from);
      if (from === undefined) {
        return undefined;
      }
      if (here !== undefined) {
        if (here.from !== from || here.name !== name) {
          return undefined;
        }
      } else if (names.isKnown(name)) {
        return undefined;
      } else {
        wanted.set(name, { name, from });
      }
    }

    const { initializer, name } = parameter;
    const isPlain =
      initializer !== undefined &&
      /^(?:boolean|string|number)$/.test(type) &&
      (ts.isStringLiteral(initializer) ||
        ts.isNumericLiteral(initializer) ||
        initializer.kind === ts.SyntaxKind.TrueKeyword ||
        initializer.kind === ts.SyntaxKind.FalseKeyword);
    if (!isPlain) {
      const mayMiss = known.questionToken !== undefined && initializer === undefined;
      edits.push({ from: name.end, to: name.end, text: `${mayMiss ? "?" : ""}: ${type}` });
    }
  }

  // `id => …` has no place for a type yet.
  const [only] = body.parameters;
  if (
    only !== undefined &&
    body.getText(source).startsWith(only.getText(source)) &&
    !body.getText(source).startsWith("(")
  ) {
    return undefined;
  }
  return { edits, wanted: [...wanted.values()] };
};
