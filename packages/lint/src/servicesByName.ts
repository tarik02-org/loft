import { defineRule } from "vite-plus/lint/plugins";
import type { Context, ESTree } from "vite-plus/lint/plugins";

import { isVisiblyEffectful } from "./effects.ts";
import { fileOf, isForTests } from "./imports.ts";

const definitionOf = (context: Context, name: ESTree.Node) =>
  context.sourceCode.scopeManager.scopes
    .flatMap(({ references }) => references)
    .find(({ identifier }) => identifier.range[0] === name.range[0])?.resolved?.defs[0];

/**
 * Whether it is a service by its name: a class, from here or from elsewhere. `SomeRpcs.of` and the `of` of an entity give
 * a table of handlers, and `JsonText.of` is a function of a module.
 */
const isService = (context: Context, tag: ESTree.Node): boolean => {
  // One of a library, such as `ChatInteraction.Handler`.
  if (tag.type === "MemberExpression") {
    return tag.property.type === "Identifier" && /^[A-Z]/.test(tag.property.name);
  }
  if (tag.type !== "Identifier" || !/^[A-Z]/.test(tag.name) || tag.name.endsWith("Rpcs")) {
    return false;
  }
  const node = definitionOf(context, tag)?.node;
  return node?.type === "ImportSpecifier" || node?.type === "ClassDeclaration";
};

const keyOf = (context: Context, entry: ESTree.Node): string =>
  entry.type === "Property" ? context.sourceCode.getText(entry.key) : context.sourceCode.getText(entry).slice(0, 40);

/**
 * Who wraps a service of a library hands on the rest of it with a spread: one by one, what a later version adds would be
 * lost without a word.
 */
const isHandedOn = (tag: ESTree.Node, entry: ESTree.Node): boolean =>
  entry.type === "SpreadElement" && tag.type === "MemberExpression";

/**
 * A service is put together of names, `Store.of({ change, forget })`, and each of its functions is declared before that,
 * `const change = Effect.fn("Store.change")(function* (…) { … })`. What it can do is seen at once then, and its functions
 * can call each other.
 */
export const servicesByName = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }

    return {
      CallExpression(node) {
        const { callee } = node;
        const [given] = node.arguments;
        if (
          callee.type !== "MemberExpression" ||
          callee.property.type !== "Identifier" ||
          callee.property.name !== "of" ||
          given?.type !== "ObjectExpression" ||
          !isService(context, callee.object)
        ) {
          return;
        }
        const tag = context.sourceCode.getText(callee.object);
        const [first, ...more] = given.properties.filter(
          (entry) =>
            !isHandedOn(callee.object, entry) && (entry.type !== "Property" || entry.value.type !== "Identifier"),
        );
        if (first !== undefined) {
          const key = keyOf(context, first);
          const named = [first, ...more].find((entry) => entry.type === "Property" && entry.key.type === "Identifier");
          const name = named === undefined ? "change" : keyOf(context, named);
          context.report({
            node: first,
            message: `Only names stand in \`${tag}.of({ … })\`: declare \`${key}\`${more.length === 0 ? "" : ` and ${more.length} more`} before it, as \`const ${name} = Effect.fn("${tag}.${name}")(function* (…) { … })\`.`,
          });
        }

        for (const entry of given.properties) {
          if (entry.type !== "Property" || entry.value.type !== "Identifier") {
            continue;
          }
          const declared = definitionOf(context, entry.value)?.node;
          const made = declared?.type === "VariableDeclarator" ? declared.init : declared;
          if (declared && made && isVisiblyEffectful(made)) {
            const { name } = entry.value;
            context.report({
              node: declared,
              message: `Declare it with \`const ${name} = Effect.fn("${tag}.${keyOf(context, entry)}")(…)\`, or with \`Effect.fnUntraced\` if a span for each call would be too many.`,
            });
          }
        }
      },
    };
  },
});
