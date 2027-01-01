import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { globalReferences } from "./globals.ts";
import { fileOf } from "./imports.ts";

const isInterval = (name: unknown) => name === "setInterval" || name === "clearInterval";

function intervalOf(identifier: Extract<ESTree.Node, { type: "Identifier" }>) {
  const { name, parent } = identifier;
  if (isInterval(name)) {
    return identifier;
  }

  if (
    (name !== "window" && name !== "globalThis") ||
    parent.type !== "MemberExpression" ||
    parent.object !== identifier
  ) {
    return undefined;
  }

  const { property, computed } = parent;
  if (
    computed
      ? property.type === "Literal" && isInterval(property.value)
      : property.type === "Identifier" && isInterval(property.name)
  ) {
    return property;
  }
  return undefined;
}

export const sharedIntervals = defineRule({
  create(context) {
    if (fileOf(context) === "packages/ui/src/page/useNow.ts") {
      return {};
    }
    return {
      Program() {
        for (const { identifier } of globalReferences(context)) {
          const node = intervalOf(identifier);
          if (node) {
            context.report({
              node,
              message:
                "Read the time with useNow or useNowSecond from @loft/ui/useNow. For repeated work use Effect.schedule with Schedule and Clock.",
            });
          }
        }
      },
    };
  },
});
