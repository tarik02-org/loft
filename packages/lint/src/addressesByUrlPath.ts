import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const MAKERS = new Set(["HttpClient", "HttpClientRequest", "Socket", "URL", "http"]);
/** Stands for a value. */
const VALUE = "\0";
const IN_QUERY = new RegExp(String.raw`[?&][\w.[\]-]+=${VALUE}`);
/** After a slash of its path, and not in the place of the host. */
const IN_PATH = new RegExp(`(?<!/)/${VALUE}`);
const IS_WHOLE = /^(?:https?|wss?):\/\//;

/** Whether it makes an address or a request of the first that it is given, by what it is called. */
const isMaker = (node: ESTree.Node): boolean =>
  node.type === "Identifier"
    ? node.name === "URL" || node.name === "fetch"
    : node.type === "CallExpression"
      ? isMaker(node.callee)
      : node.type === "MemberExpression" && node.object.type === "Identifier" && MAKERS.has(node.object.name);

/**
 * What stands in the path or the query of an address has to be encoded, or it leads elsewhere. The linter knows no types,
 * and most texts with slashes are files and IDs. So this sees an address by its scheme, by its query, and by who takes it.
 */
export const addressesByUrlPath = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }
    return {
      TemplateLiteral(node) {
        const { parent, quasis } = node;
        if (node.expressions.length === 0 || parent.type === "TaggedTemplateExpression") {
          return;
        }
        const text = quasis.map(({ value }) => value.cooked ?? "").join(VALUE);
        const isTaken =
          (parent.type === "CallExpression" || parent.type === "NewExpression") &&
          parent.arguments[0] === node &&
          isMaker(parent.callee);
        const isAddress = IS_WHOLE.test(text) || (isTaken && !text.startsWith("."));
        if (IN_QUERY.test(text) || (isAddress && IN_PATH.test(text))) {
          context.report({
            node,
            message:
              "Make addresses with `UrlPath.make` of @loft/utils/UrlPath, which encodes each value. `UrlPath.raw` is for what is an address already, and `UrlPath.segments` for a path.",
          });
        }
      },
    };
  },
});
