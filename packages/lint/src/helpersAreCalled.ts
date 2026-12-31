import { defineRule } from "vite-plus/lint/plugins";

import { fileOf } from "./imports.ts";

const HELPERS = /\/(?:test\/support|src\/testing)\/(?!.*\.test\.tsx?$)/;
const OF_A_FILE = new Set(["afterAll", "afterEach", "beforeAll", "beforeEach", "forFile"]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);

/**
 * Files of tests share a process, and a helper is loaded once for all of them. What it began as it was loaded would end
 * with the first of these files, and the others would find it gone.
 */
export const helpersAreCalled = defineRule({
  create(context) {
    if (!HELPERS.test(fileOf(context))) {
      return {};
    }
    let depth = 0;
    const enter = () => {
      depth += 1;
    };
    const leave = () => {
      depth -= 1;
    };
    return {
      ...Object.fromEntries(
        [...FUNCTIONS].flatMap((name) => [[name, enter] as const, [`${name}:exit`, leave] as const]),
      ),
      CallExpression(node) {
        if (depth === 0 && node.callee.type === "Identifier" && OF_A_FILE.has(node.callee.name)) {
          context.report({
            node,
            message: `Files of tests share this module, and \`${node.callee.name}\` is for one of them. Make it a function that each file calls.`,
          });
        }
      },
    };
  },
});
