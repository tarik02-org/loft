import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const COLLECTIONS = new Set(["Map", "Set", "WeakMap", "WeakSet"]);
/** `Latch.makeUnsafe`, `Effect.runSync`, and what React and zustand share by. */
const MAKES = /^(?:createContext|createStore|runSync|\w*Unsafe)$/;

const nameOf = (called: ESTree.Expression): string | undefined =>
  called.type === "Identifier"
    ? called.name
    : called.type === "MemberExpression" && called.property.type === "Identifier"
      ? called.property.name
      : undefined;

const keeps = (made: ESTree.Expression | null): boolean =>
  made?.type === "NewExpression"
    ? // With something in it from the start it is a table to look things up in.
      made.arguments.length === 0 && COLLECTIONS.has(nameOf(made.callee) ?? "")
    : made?.type === "CallExpression" && MAKES.test(nameOf(made.callee) ?? "");

/** Each plugin has a copy of the contracts that it uses, so whatever one of them kept would be there several times. */
export const contractKeepsNothing = defineRule({
  create(context) {
    const file = fileOf(context);
    if (!/^plugins\/[^/]+\/src\/contract\//.test(file) || isForTests(file)) {
      return {};
    }
    return {
      Program({ body }) {
        for (const statement of body) {
          const declared = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
          if (declared?.type !== "VariableDeclaration") {
            continue;
          }
          for (const node of declared.declarations) {
            if (declared.kind !== "const" || keeps(node.init)) {
              context.report({
                node,
                message:
                  "A contract keeps nothing, as each plugin that uses it has a copy of its own. Give a service for what is to be there once.",
              });
            }
          }
        }
      },
    };
  },
});
