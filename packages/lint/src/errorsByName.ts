import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { reasons } from "./reasons.ts";
import { fileOf, isForTests } from "./imports.ts";

const BROAD = /^(Effect|Stream)\.(mapError(Eager)?|mapErrorCause|catch(Eager|If)?|catchCause|ignoreCause)$/;
const LOSS = /^(Effect|Stream)\.(ignore|option|orDie)$/;
const key = (node: ESTree.Node): string | undefined =>
  node.type === "Identifier"
    ? node.name
    : node.type === "Literal" && typeof node.value === "string"
      ? node.value
      : undefined;

const inputOf = (node: ESTree.Node): ESTree.Node | undefined => {
  const parent = node.parent;
  if (parent?.type !== "CallExpression") {
    return undefined;
  }
  if (parent.callee === node) {
    return parent.arguments[0];
  }
  const index = parent.arguments.findIndex((argument) => argument === node);
  if (parent.callee.type === "MemberExpression" && key(parent.callee.property) === "pipe") {
    return index === 0 ? parent.callee.object : parent.arguments[index - 1];
  }
  return key(parent.callee) === "pipe" ? parent.arguments[index - 1] : undefined;
};

export const errorsByName = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }
    const source = context.sourceCode;
    if (
      !/\b(mapError(Eager)?|mapErrorCause|catch(Eager|Tags?|Reasons?|If|CauseIf|Cause)?|ignoreCause|option|ignore|orDie|fail)\b/.test(
        source.text,
      )
    ) {
      return {};
    }

    const references = source.scopeManager.scopes.flatMap((scope) => scope.references).filter((ref) => ref.isRead());
    const bindings = new Map(references.map((ref) => [ref.identifier.range[0], ref.resolved]));
    const boundaries = reasons(context).boundary;

    /** Follow the actual binding, including destructured operators, not a local with the same spelling. */
    const origin = (node: ESTree.Node, seen = new Set<ESTree.Node>()): string | undefined => {
      if (seen.has(node)) {
        return undefined;
      }
      seen.add(node);
      if (
        node.type === "TSAsExpression" ||
        node.type === "TSNonNullExpression" ||
        node.type === "TSSatisfiesExpression"
      ) {
        return origin(node.expression, seen);
      }
      if (node.type === "MemberExpression") {
        const root = origin(node.object, seen);
        if (root === undefined || (node.computed && node.property.type !== "Literal")) {
          return undefined;
        }
        return root === "effect" ? key(node.property) : `${root}.${key(node.property)}`;
      }
      if (node.type !== "Identifier") {
        return undefined;
      }
      const def = bindings.get(node.range[0])?.defs[0];
      if (!def) {
        return node.name === "Effect" || node.name === "Stream" ? node.name : undefined;
      }
      const value = def.node;
      if (value.type === "ImportNamespaceSpecifier" || value.type === "ImportSpecifier") {
        if (value.parent.type !== "ImportDeclaration") {
          return undefined;
        }
        const from = value.parent.source.value;
        if (typeof from !== "string" || !/^effect(?:\/(Effect|Stream))?$/.test(from)) {
          return undefined;
        }
        const module = from.split("/")[1];
        if (value.type === "ImportNamespaceSpecifier") {
          return module ?? "effect";
        }
        return module ? `${module}.${key(value.imported)}` : key(value.imported);
      }
      if (value.type !== "VariableDeclarator" || !value.init) {
        return undefined;
      }
      const root = origin(value.init, seen);
      if (!root || value.id.type !== "ObjectPattern") {
        return root;
      }
      for (const prop of value.id.properties) {
        if (prop.type === "Property" && prop.value.range[0] === def.name.range[0]) {
          return root === "effect" ? key(prop.key) : `${root}.${key(prop.key)}`;
        }
      }
      return undefined;
    };

    const discards = (node: ESTree.Node, seen = new Set<ESTree.Node>()): boolean => {
      if (seen.has(node)) {
        return false;
      }
      seen.add(node);
      if (node.type === "Identifier") {
        const defined = bindings.get(node.range[0])?.defs[0]?.node;
        const target = defined?.type === "VariableDeclarator" ? defined.init : defined;
        return !!target && discards(target, seen);
      }
      if (
        node.type !== "ArrowFunctionExpression" &&
        node.type !== "FunctionExpression" &&
        node.type !== "FunctionDeclaration"
      ) {
        return false;
      }
      const first = node.params[0];
      return (
        !first ||
        !references.some((ref) => {
          const at = ref.resolved?.defs[0]?.name.range[0];
          return at !== undefined && first.range[0] <= at && at < first.range[1] && ref.isRead();
        })
      );
    };

    /** The last argument of these overloads catches every tag the cases did not name. */
    const hasFallback = (name: string, call: ESTree.CallExpression): boolean => {
      const [given] = call.arguments;
      const def = given?.type === "Identifier" ? bindings.get(given.range[0])?.defs[0]?.node : undefined;
      const first = def?.type === "VariableDeclarator" ? def.init : given;
      const n = call.arguments.length;
      if (/^(Effect|Stream)\.catchReasons?$/.test(name)) {
        const arity = name.endsWith("Reasons") ? 3 : 4;
        return n > arity || (n === arity && first?.type === "Literal");
      }
      if (/^(Effect|Stream)\.catchTag$/.test(name)) {
        return n === 4 || (n === 3 && (first?.type === "Literal" || first?.type === "ArrayExpression"));
      }
      return /^(Effect|Stream)\.catchTags$/.test(name) && (n === 3 || (n === 2 && first?.type === "ObjectExpression"));
    };

    const check = (node: ESTree.Node) => {
      const parent = node.parent;
      if (
        parent?.type === "VariableDeclarator" &&
        parent.init === node &&
        parent.id.type === "Identifier" &&
        parent.parent.parent?.type !== "ExportNamedDeclaration"
      ) {
        return;
      }
      if (node.type === "Identifier" && !bindings.has(node.range[0])) {
        return;
      }
      const name = origin(node);
      if (!name) {
        return;
      }
      const call = parent?.type === "CallExpression" && parent.callee === node ? parent : undefined;
      if (call && /^(Effect|Stream)\.catch(Cause)?If$/.test(name)) {
        const predicate = call.arguments.at(-2);
        if (
          predicate?.type === "ArrowFunctionExpression" &&
          predicate.body.type === "Literal" &&
          predicate.body.value === true
        ) {
          context.report({
            node,
            message: "An unconditional predicate catches every failure. Name the ones you mean.",
          });
          return;
        }
      }
      if (BROAD.test(name) || (call && hasFallback(name, call))) {
        const handler = call?.arguments.at(-1);
        if (/\.mapError(Eager)?$/.test(name) && handler && discards(handler)) {
          context.report({ node, message: "This loses the error. Catch the one you mean with catchTag." });
        } else if (!boundaries.has(node.loc.start.line)) {
          context.report({
            node,
            message: name.endsWith(".catchIf")
              ? "Use catchReason for a nested reason or catchTag for an error. If neither can name it, explain why with // BOUNDARY: on the line above."
              : `${name} takes unnamed failures, including future ones. Catch by tag, or say why the whole channel is meant with // BOUNDARY: on the line above.`,
          });
        }
        return;
      }
      if (call && /^(Effect|Stream)\.fail$/.test(name)) {
        const reason = call.arguments[0];
        if ((reason?.type === "NewExpression" || reason?.type === "CallExpression") && key(reason.callee) === "Error") {
          context.report({ node, message: "Give failures a tagged error, not a plain Error." });
        }
      }
      if (!LOSS.test(name)) {
        return;
      }
      const inner = inputOf(node);
      if (inner?.type !== "CallExpression") {
        return;
      }
      const operation = origin(inner.callee);
      if (/^(Effect|Stream)\.(fail|failCause)$/.test(operation ?? "")) {
        context.report({
          node,
          message: "Handle this failure instead of immediately dropping it or making it a defect.",
        });
      } else if (
        !boundaries.has(node.loc.start.line) &&
        (operation === "Effect.tryPromise" ||
          (inner.callee.type === "MemberExpression" && /^(client|route|rpc)$/.test(key(inner.callee.object) ?? "")))
      ) {
        context.report({
          node,
          message:
            "Handle the remote failure, or explain why this call may lose it with // BOUNDARY: on the line above.",
        });
      }
    };

    return {
      MemberExpression: check,
      Identifier: check,
      ExportNamedDeclaration(node) {
        const from = node.source?.value;
        if (from !== "effect/Effect" && from !== "effect/Stream") {
          return;
        }
        for (const spec of node.specifiers) {
          if (BROAD.test(`${from.slice(7)}.${key(spec.local)}`)) {
            context.report({
              node: spec,
              message: "Keep the original Effect operator visible where failures are handled.",
            });
          }
        }
      },
    };
  },
});
