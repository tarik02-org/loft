import { defineRule } from "vite-plus/lint/plugins";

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
      return {
        VariableDeclarator(node) {
          const { id, init } = node;
          if (
            id.type !== "Identifier" ||
            !MAKER.test(id.name) ||
            init === null ||
            !(isVisiblyEffect(init) || isVisiblyEffectful(init))
          ) {
            return;
          }
          found += 1;
          if (!isOlder) {
            context.report({
              node: id,
              message: `Write \`const ${id.name} = Effect.fn("${id.name}")(function* (…) { … })\`, and call it where it is used.`,
            });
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
