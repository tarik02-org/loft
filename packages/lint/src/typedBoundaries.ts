import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { reasons } from "./reasons.ts";
import { fileOf, isForTests } from "./imports.ts";

type Assertion = ESTree.TSAsExpression | ESTree.TSTypeAssertion;

const isAssertion = (node: ESTree.Node): node is Assertion =>
  node.type === "TSAsExpression" || node.type === "TSTypeAssertion";

const isUntyped = (type: ESTree.TSType | undefined): boolean =>
  type?.type === "TSAnyKeyword" || type?.type === "TSUnknownKeyword";

const named = (key: ESTree.Node, computed: boolean, name: string): boolean =>
  (!computed && key.type === "Identifier" && key.name === name) ||
  (key.type === "Literal" && key.value === name) ||
  (key.type === "TemplateLiteral" && key.expressions.length === 0 && key.quasis[0]?.value.cooked === name);

const calls = (node: ESTree.CallExpression, owner: string, method: string): boolean => {
  const { callee } = node;
  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === owner &&
    named(callee.property, callee.computed, method)
  );
};

export const typedBoundaries = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }

    const source = context.sourceCode;
    const { safety, boundary } = reasons(context);

    if (!/\bas\b|<|_tag|cause/.test(source.text)) {
      return {};
    }
    const bindings = new Map(
      source.scopeManager.scopes.flatMap((scope) =>
        scope.references.map((ref) => [ref.identifier.range[0], ref.resolved] as const),
      ),
    );
    const untyped = (input: ESTree.Node, seen = new Set<ESTree.Node>()): boolean => {
      if (seen.has(input)) {
        return false;
      }
      seen.add(input);
      if (isAssertion(input)) {
        return input.typeAnnotation.type === "TSUnknownKeyword";
      }
      if (input.type === "CallExpression") {
        return calls(input, "JSON", "parse");
      }
      if (input.type !== "Identifier") {
        return false;
      }
      const variable = bindings.get(input.range[0]);
      const def = variable?.defs[0];
      if (!def) {
        return false;
      }
      const node = def.node;
      if (
        variable.identifiers.some((id) => isUntyped(id.typeAnnotation?.typeAnnotation)) ||
        node.type === "CatchClause"
      ) {
        return true;
      }
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init) {
        return untyped(node.init, seen);
      }
      if (def.type !== "Parameter") {
        return false;
      }
      const prop = node.parent;
      if (prop?.type !== "Property" || !named(prop.key, prop.computed, "catch")) {
        return false;
      }
      const call = prop.parent.parent;
      if (call?.type !== "CallExpression") {
        return false;
      }
      if (call.callee.type === "Identifier") {
        const spec = bindings.get(call.callee.range[0])?.defs[0]?.node;
        return (
          spec?.type === "ImportSpecifier" &&
          spec.parent.type === "ImportDeclaration" &&
          spec.parent.source.value === "effect/Effect" &&
          (named(spec.imported, false, "try") || named(spec.imported, false, "tryPromise"))
        );
      }
      return (
        call.callee.type === "MemberExpression" &&
        (named(call.callee.property, call.callee.computed, "tryPromise") ||
          named(call.callee.property, call.callee.computed, "try"))
      );
    };

    const check = (node: Assertion) => {
      const { expression, typeAnnotation } = node;
      if (typeAnnotation.type === "TSUnknownKeyword" || safety.has(node.loc.start.line)) {
        return;
      }
      if (typeAnnotation.type === "TSAnyKeyword" || typeAnnotation.type === "TSNeverKeyword" || untyped(expression)) {
        context.report({
          node,
          message:
            "Decode the value or narrow it. If the assertion holds, say why immediately above it with `// SAFETY: …`.",
        });
      }
    };

    const checkTag = (node: ESTree.Node) => {
      if (!boundary.has(node.loc.start.line)) {
        context.report({
          node,
          message:
            "Match the known tag or use Predicate.isTagged. For an untyped JS boundary, explain it immediately above with `// BOUNDARY: …`.",
        });
      }
    };

    return {
      TSAsExpression: check,
      TSTypeAssertion: check,
      BinaryExpression(node) {
        if (node.operator === "in" && named(node.left, true, "_tag")) {
          checkTag(node);
        }
      },
      UnaryExpression(node) {
        if (node.operator !== "typeof") {
          return;
        }
        const arg = node.argument.type === "ChainExpression" ? node.argument.expression : node.argument;
        if (arg.type === "MemberExpression" && named(arg.property, arg.computed, "_tag")) {
          checkTag(node);
        }
      },
      CallExpression(node) {
        if (!calls(node, "Object", "assign") || node.arguments[0]?.type === "ObjectExpression") {
          return;
        }
        for (const argument of node.arguments.slice(1)) {
          if (
            argument.type === "ObjectExpression" &&
            argument.properties.some((prop) => prop.type === "Property" && named(prop.key, prop.computed, "cause"))
          ) {
            context.report({
              node,
              message: "Pass cause when constructing the error, not afterwards with Object.assign.",
            });
            return;
          }
        }
      },
    };
  },
});
