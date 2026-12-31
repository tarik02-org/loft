import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const IN_APP = /^(?:packages\/(?:client|ui|web)\/src|plugins\/[^/]+\/src\/(?:client|web))\//;
/** Of the router, and of a query. */
const FUNCTIONS = new Set(["navigate", "refetch"]);
/** Of queries, and of promises themselves. */
const METHODS = new Set([
  "cancelQueries",
  "catch",
  "finally",
  "invalidateQueries",
  "prefetchQuery",
  "refetch",
  "refetchQueries",
  "then",
]);

const isPromise = (node: ESTree.Expression): boolean => {
  const call = node.type === "ChainExpression" ? node.expression : node;
  if (call.type !== "CallExpression") {
    return false;
  }
  const { callee } = call;
  return callee.type === "Identifier"
    ? FUNCTIONS.has(callee.name)
    : callee.type === "MemberExpression" && callee.property.type === "Identifier" && METHODS.has(callee.property.name);
};

/** An effect that `void` stands before does nothing, and no other rule sees it: that one knows only a line of its own. */
export const voidOfPromises = defineRule({
  create(context) {
    const file = fileOf(context);
    if (!IN_APP.test(file) || isForTests(file)) {
      return {};
    }
    return {
      UnaryExpression(node) {
        if (node.operator === "void" && node.argument.type !== "Literal" && !isPromise(node.argument)) {
          context.report({
            node,
            message:
              "This may be an effect, which does nothing here. Start it, or hand a promise to `unheard` of `@loft/utils/answering`, which takes nothing else.",
          });
        }
      },
    };
  },
});
