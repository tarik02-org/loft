import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests, onImports } from "./imports.ts";

const CLIENT = /^effect\/http\/(?:Fetch)?HttpClient/;
const RESPONSE = "effect/http/HttpClientResponse";
/** Who answers somebody compares statuses of its own, unless it has the other kind of response too. */
const ANSWER = "effect/http/HttpServerResponse";
const COMPARISONS = new Set(["===", "!==", "<", "<=", ">", ">="]);
const LOOKUPS = new Set(["has", "includes"]);
/** What these call a function with is an error, or for `filterStatus` the number that it asks about. */
const GIVES_NO_RESPONSE = /^(?:catch|filterStatus|mapError|retry|tapError)/;

const nameOf = (node: ESTree.Node): string | undefined =>
  node.type === "Identifier"
    ? node.name
    : node.type === "MemberExpression" && node.property.type === "Identifier"
      ? node.property.name
      : undefined;

const isNumber = (node: ESTree.Node | null): boolean => node?.type === "Literal" && typeof node.value === "number";

const isStatus = (node: ESTree.Node): boolean =>
  nameOf(node.type === "ChainExpression" ? node.expression : node) === "status";

/** What a value is read from: `answer` of `answer.response?.status`. */
const rootOf = (node: ESTree.Node): ESTree.Node =>
  node.type === "ChainExpression"
    ? rootOf(node.expression)
    : node.type === "MemberExpression"
      ? rootOf(node.object)
      : node;

/**
 * `HttpClientResponse.matchStatus` has each status beside what it means, and `orElse` for those nobody has thought of. The
 * linter knows no types here, so this goes by names: a `status` that is compared with a number, in a file that takes
 * something of Effect's client. An error has one too, and is told by the type that a parameter has, or by who gives it.
 */
export const statusesByMatch = defineRule({
  create(context) {
    if (isForTests(fileOf(context))) {
      return {};
    }
    const taken = new Set<string>();
    const isOfClient = () =>
      taken.has(RESPONSE) || (!taken.has(ANSWER) && [...taken].some((from) => CLIENT.test(from)));

    const isOfResponse = (node: ESTree.Node): boolean => {
      const root = rootOf(node);
      if (root.type !== "Identifier") {
        return root.type !== "ThisExpression";
      }
      const defined = context.sourceCode.scopeManager.scopes
        .flatMap(({ references }) => references)
        .find(({ identifier }) => identifier.range[0] === root.range[0])?.resolved?.defs[0];
      if (defined?.node.type === "VariableDeclarator") {
        const { init } = defined.node;
        return init === null || isOfResponse(init);
      }
      if (defined?.type !== "Parameter" || !("params" in defined.node)) {
        return true;
      }
      const [at] = defined.name.range;
      const parameter = defined.node.params.find(({ range: [from, to] }) => from <= at && at < to);
      const pattern = parameter?.type === "AssignmentPattern" ? parameter.left : parameter;
      if (pattern !== undefined && "typeAnnotation" in pattern && pattern.typeAnnotation) {
        return /\bHttpClientResponse\b|^:\s*number$/.test(context.sourceCode.getText(pattern.typeAnnotation));
      }
      let above: ESTree.Node | null = defined.node.parent;
      while (above !== null && above.type !== "CallExpression") {
        above = above.parent;
      }
      return !GIVES_NO_RESPONSE.test((above && nameOf(above.callee)) ?? "");
    };
    const look = (node: ESTree.Node, status: ESTree.Node) => {
      if (isStatus(status) && isOfClient() && isOfResponse(status)) {
        context.report({
          node,
          message:
            "Tell statuses apart with `HttpClientResponse.matchStatus`. Where all but some are a failure, there are `filterStatusOk` and `filterStatus`.",
        });
      }
    };

    return {
      ...onImports(({ from }) => {
        taken.add(from);
      }),
      BinaryExpression(node) {
        if (COMPARISONS.has(node.operator)) {
          const [one, other] = [node.left, node.right];
          look(node, isNumber(other) ? one : isNumber(one) ? other : node);
        }
      },
      SwitchStatement(node) {
        if (node.cases.some(({ test }) => isNumber(test))) {
          look(node.discriminant, node.discriminant);
        }
      },
      CallExpression(node) {
        const [asked] = node.arguments;
        if (asked !== undefined && node.callee.type === "MemberExpression" && LOOKUPS.has(nameOf(node.callee) ?? "")) {
          look(node, asked);
        }
      },
    };
  },
});
