import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { isVisiblyEffect, isVisiblyEffectful } from "./effects.ts";
import { fileOf, isForTests } from "./imports.ts";
import { OLDER_MAKERS } from "./older.ts";

const MAKER = /^make(?:[A-Z]|$)/;

/**
 * What makes something is a function, `Effect.fn("makeStore")(function* () { … })`, and is called wherever it is used. So
 * all of them read alike, and each has its span.
 */
export const makersByFnBut = (older: ReadonlySet<string>) =>
  defineRule({
    create(context) {
      const file = fileOf(context);
      if (isForTests(file)) {
        return {};
      }
      const isOlder = older.has(file);
      let found = 0;
      const report = (id: ESTree.BindingIdentifier) => {
        found += 1;
        if (!isOlder) {
          context.report({
            node: id,
            message: `Write \`const ${id.name} = Effect.fn("${id.name}")(function* (…) { … })\`, and call it where it is used.`,
          });
        }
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
        "Program:exit"(node) {
          if (isOlder && found === 0) {
            context.report({
              node,
              message: "All is well here now: take the file out of `OLDER_MAKERS` in packages/lint/src/older.ts.",
            });
          }
        },
      };
    },
  });
export const makersByFn = makersByFnBut(OLDER_MAKERS);
