import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { isVisiblyEffect, isVisiblyEffectful } from "./effects.ts";
import { fileOf, isForTests } from "./imports.ts";

const MAKER = /^make(?:[A-Z]|$)/;

/**
 * What makes something is a function, `Effect.fn("makeStore")(function* () { … })`, and is called wherever it is used. So
 * all of them read alike, and each has its span.
 */
export const makersByFn = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }

    const report = (id: ESTree.BindingIdentifier) => {
      context.report({
        node: id,
        message: `Write \`const ${id.name} = Effect.fn("${id.name}")(function* (…) { … })\`, and call it where it is used.`,
      });
    };

    return {
      VariableDeclarator({ id, init }) {
        if (
          id.type === "Identifier" &&
          MAKER.test(id.name) &&
          init !== null &&
          (isVisiblyEffect(init) || isVisiblyEffectful(init))
        ) {
          report(id);
        }
      },
      FunctionDeclaration(node) {
        if (node.id !== null && MAKER.test(node.id.name) && isVisiblyEffectful(node)) {
          report(node.id);
        }
      },
    };
  },
});
