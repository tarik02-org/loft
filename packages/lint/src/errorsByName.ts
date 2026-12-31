import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const MODULES = new Set(["Effect", "Stream"]);

const isMapError = ({ callee }: ESTree.CallExpression): boolean =>
  callee.type === "MemberExpression" &&
  callee.object.type === "Identifier" &&
  MODULES.has(callee.object.name) &&
  callee.property.type === "Identifier" &&
  callee.property.name === "mapError";

const takesNothing = (node: ESTree.Node | null | undefined): boolean =>
  (node?.type === "ArrowFunctionExpression" ||
    node?.type === "FunctionExpression" ||
    node?.type === "FunctionDeclaration") &&
  node.params.length === 0;

/**
 * `Effect.mapError(() => new Gone())` says the same of any error, also of one that comes into the channel later and means
 * something else: a server that is away was told as a folder that is not there. `catchTag` names the error that is meant,
 * and lets the others through to where the types ask for them. One that reads the error may still be `mapError`.
 */
export const errorsByName = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }
    /** The function that a name of this module stands for. */
    const meantBy = ({ range: [from] }: ESTree.Node): ESTree.Node | null | undefined => {
      const defined = context.sourceCode.scopeManager.scopes
        .flatMap(({ references }) => references)
        .find(({ identifier }) => identifier.range[0] === from)?.resolved?.defs[0]?.node;
      return defined?.type === "VariableDeclarator" ? defined.init : defined;
    };
    return {
      CallExpression(node) {
        const by = node.arguments.at(-1);
        if (by !== undefined && isMapError(node) && takesNothing(by.type === "Identifier" ? meantBy(by) : by)) {
          context.report({
            node,
            message:
              "This says the same of every error, also of those that come later. Name the one that is meant, with `catchTag`.",
          });
        }
      },
    };
  },
});
