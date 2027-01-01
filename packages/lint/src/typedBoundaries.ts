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

    const untyped = new Set<number>();
    if (/\b(?:unknown|any)\b/.test(source.text)) {
      for (const scope of source.scopeManager.scopes) {
        for (const variable of scope.variables) {
          const declared = variable.identifiers.some((id) => isUntyped(id.typeAnnotation?.typeAnnotation));
          const asserted = variable.defs.some(
            ({ node }) =>
              node.type === "VariableDeclarator" &&
              node.id.type === "Identifier" &&
              node.init !== null &&
              isAssertion(node.init) &&
              node.init.typeAnnotation.type === "TSUnknownKeyword",
          );
          if (declared || asserted) {
            for (const reference of variable.references) {
              untyped.add(reference.identifier.range[0]);
            }
          }
        }
      }
    }

    const check = (node: Assertion) => {
      const { expression, typeAnnotation } = node;
      if (typeAnnotation.type === "TSUnknownKeyword" || safety.has(node.loc.start.line)) {
        return;
      }
      if (
        typeAnnotation.type === "TSAnyKeyword" ||
        typeAnnotation.type === "TSNeverKeyword" ||
        (isAssertion(expression) && expression.typeAnnotation.type === "TSUnknownKeyword") ||
        (expression.type === "Identifier" && untyped.has(expression.range[0])) ||
        (expression.type === "CallExpression" && calls(expression, "JSON", "parse"))
      ) {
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
