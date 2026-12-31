import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const MAKES = /^(?:(?:decode|encode)(?:Unknown)?(?:Sync|Effect|Option|Result|Exit|Promise)|is|asserts|fromJsonString)$/;
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);

const isMaker = (node: ESTree.Node): boolean =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "Schema" &&
  node.callee.property.type === "Identifier" &&
  MAKES.test(node.callee.property.name);

const isInFunction = (node: ESTree.Node): boolean => {
  for (let above: ESTree.Node | null = node.parent; above !== null; above = above.parent) {
    if (FUNCTIONS.has(above.type)) {
      return true;
    }
  }
  return false;
};

/**
 * `Schema.decodeEffect(Row)` makes a decoder, which is for the top of a module, once. A function that is given a schema
 * may make its own there, if it then keeps it: `Schema.decodeEffect(schema)(text)` makes one for each text.
 */
export const schemaOnce = defineRule({
  create(context) {
    /** Whether it has a name of a function around it, such as a schema that one is given. */
    const hasLocal = ({ range: [from, to] }: ESTree.Node): boolean =>
      context.sourceCode.scopeManager.scopes.some(({ references }) =>
        references.some(({ identifier, resolved }) => {
          const defined = resolved?.defs[0]?.name.range[0];
          return (
            identifier.range[0] >= from &&
            identifier.range[1] <= to &&
            defined !== undefined &&
            (defined < from || defined > to) &&
            resolved?.scope.type !== "module"
          );
        }),
      );
    return {
      CallExpression(node) {
        // Of two within each other, the outer one is told.
        if (!isMaker(node) || isMaker(node.parent) || !isInFunction(node)) {
          return;
        }
        const isUsedAtOnce = node.parent.type === "CallExpression" && node.parent.callee === node;
        if (hasLocal(node) && !isUsedAtOnce) {
          return;
        }
        context.report({
          node,
          message:
            "This makes a decoder anew each time. Make it once, at the top of the module, or where the schema is given.",
        });
      },
    };
  },
});
