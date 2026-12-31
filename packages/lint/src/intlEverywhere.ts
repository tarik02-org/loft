import { defineRule } from "vite-plus/lint/plugins";

import { CLIENT } from "./clientDrawsNothing.ts";
import { fileOf, isForTests } from "./imports.ts";

/** What the app has of others: these and `CLIENT` also run in the engine of a native app. */
const SHARED = /^(?:packages\/(?:domain|utils)|plugins\/[^/]+)\/src\/(?!server\/|web\/|adapters\/)/;
/** What Hermes has, the engine of React Native. */
const THERE = new Set(["Collator", "DateTimeFormat", "NumberFormat"]);

/** Where a module makes one of the others as it is loaded, nothing of a native app would start. */
export const intlEverywhere = defineRule({
  create(context) {
    const file = fileOf(context);
    if (isForTests(file) || !(CLIENT.test(file) || SHARED.test(file))) {
      return {};
    }
    return {
      MemberExpression(node) {
        const { object, property } = node;
        if (
          object.type === "Identifier" &&
          object.name === "Intl" &&
          property.type === "Identifier" &&
          !THERE.has(property.name)
        ) {
          context.report({
            node,
            message: `React Native has no \`Intl.${property.name}\`, and this also runs there. @loft/utils/Listed makes lists.`,
          });
        }
      },
    };
  },
});
