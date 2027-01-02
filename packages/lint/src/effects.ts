import type { ESTree } from "vite-plus/lint/plugins";

/** What of `Effect` answers with something else than an effect. */
const NO_EFFECT = /^(?:fn|fnUntraced|is[A-Z]\w*|run\w*)$/;

/** `map` of `Effect.map`. */
export const effectApi = (node: ESTree.Node): string | undefined =>
  node.type === "MemberExpression" &&
  node.object.type === "Identifier" &&
  node.object.name === "Effect" &&
  node.property.type === "Identifier"
    ? node.property.name
    : undefined;

/**
 * Whether it is an effect by what is written there. The linter knows no types here, so a call of something that answers
 * with one passes.
 */
export const isVisiblyEffect = (node: ESTree.Node): boolean => {
  if (node.type !== "CallExpression") {
    return false;
  }
  const api = effectApi(node.callee);
  if (api !== undefined) {
    return !NO_EFFECT.test(api);
  }
  const { callee } = node;
  if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier" || callee.property.name !== "pipe") {
    return false;
  }
  const last = node.arguments.at(-1);
  return last === undefined || last.type === "Identifier"
    ? isVisiblyEffect(callee.object)
    : effectApi(last) !== undefined || isVisiblyEffect(last);
};

/** Whether it is a function that answers with one. */
export const isVisiblyEffectful = (node: ESTree.Node): boolean => {
  if (
    node.type !== "ArrowFunctionExpression" &&
    node.type !== "FunctionDeclaration" &&
    node.type !== "FunctionExpression"
  ) {
    return false;
  }
  const { body } = node;
  if (body === null || body.type !== "BlockStatement") {
    return body !== null && isVisiblyEffect(body);
  }
  const last = body.body.at(-1);
  return last?.type === "ReturnStatement" && last.argument !== null && isVisiblyEffect(last.argument);
};
