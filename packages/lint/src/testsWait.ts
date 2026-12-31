import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const REFUSED: ReadonlyMap<string, string> = new Map([
  // Where the time itself is meant, `timeoutOption` says what follows.
  ["timeout", "Wait with `waitFor` or `waitUntil` of @loft/domain/testing/waiting, which have no limit."],
  [
    "sleep",
    "Wait for what is meant, with `waitUntil` of @loft/domain/testing/waiting, or look with `stays` whether something does not happen. A slow host needs longer than you think.",
  ],
]);

/** A test waits for things and not for so long, and a wait has the limit of its test alone. */
export const testsWait = defineRule({
  create(context) {
    const file = fileOf(context);
    if (!isForTests(file)) {
      return {};
    }
    return {
      MemberExpression({ object, property }) {
        if (object.type !== "Identifier" || object.name !== "Effect" || property.type !== "Identifier") {
          return;
        }
        const message = REFUSED.get(property.name);
        // Stand-ins may be as slow as they are told to be.
        if (message !== undefined && !(property.name === "sleep" && file.includes("/src/testing/"))) {
          context.report({ node: property, message });
        }
      },
    };
  },
});
