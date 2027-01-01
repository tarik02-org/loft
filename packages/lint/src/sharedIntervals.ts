import { defineRule } from "vite-plus/lint/plugins";
import type { Context, ESTree } from "vite-plus/lint/plugins";

import { globalReferences } from "./globals.ts";
import { fileOf } from "./imports.ts";

function timerOf(identifier: Extract<ESTree.Node, { type: "Identifier" }>) {
  const { name, parent } = identifier;
  if (name !== "window" && name !== "globalThis") {
    return { name, node: identifier };
  }
  if (parent.type !== "MemberExpression" || parent.object !== identifier) {
    return undefined;
  }
  const { property, computed } = parent;
  if (!computed && property.type === "Identifier") {
    return { name: property.name, node: parent };
  }
  return computed && property.type === "Literal" ? { name: property.value, node: parent } : undefined;
}

const enclosingFunction = (node: ESTree.Node) => {
  for (let above = node.parent; above; above = above.parent) {
    if (
      above.type === "FunctionDeclaration" ||
      above.type === "FunctionExpression" ||
      above.type === "ArrowFunctionExpression"
    ) {
      return above;
    }
  }
  return undefined;
};

/** A timer schedules its own function, directly or through a callback like `() => tick()`. */
function repeats(context: Context, call: ESTree.CallExpression): boolean {
  const callback = call.arguments[0];
  const owner = enclosingFunction(call);
  if (owner === undefined || !callback) {
    return false;
  }
  return context.sourceCode.scopeManager.scopes.some(({ references }) =>
    references.some(({ identifier, resolved }) => {
      const definition = resolved?.defs[0];
      const fn =
        definition?.type === "FunctionName"
          ? definition.node
          : definition?.node.type === "VariableDeclarator"
            ? definition.node.init
            : undefined;
      if (fn !== owner) {
        return false;
      }
      if (callback === identifier) {
        return true;
      }
      const use = identifier.parent;
      return use.type === "CallExpression" && use.callee === identifier && enclosingFunction(use) === callback;
    }),
  );
}

export const sharedIntervals = defineRule({
  create(context) {
    if (fileOf(context) === "packages/ui/src/page/useNow.ts") {
      return {};
    }
    return {
      Program() {
        for (const { identifier } of globalReferences(context)) {
          const timer = timerOf(identifier);
          if (!timer) {
            continue;
          }
          const { node, name } = timer;
          const call = node.parent;
          if (
            name === "setInterval" ||
            name === "clearInterval" ||
            (name === "setTimeout" && call.type === "CallExpression" && call.callee === node && repeats(context, call))
          ) {
            context.report({
              node,
              message:
                "Read the time with useNow, useNowSecond or useCountdown from @loft/ui/useNow. For repeated work use Effect.schedule with Schedule and Clock.",
            });
          }
        }
      },
    };
  },
});
