import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

import { fileOf, isForTests } from "./imports.ts";

const IN_APP = /^plugins\/[^/]+\/src\/(?:client|web)\//;
/** What runs an effect as a promise, or waits for one. `runFork` and `runCallback` are for what goes on by itself. */
const PROMISED: ReadonlyMap<string, RegExp> = new Map([
  ["Effect", /^runPromise/],
  ["Promise", /./],
]);

/** Nobody looks at what these answer, so an effect would do nothing there. */
const HEARD = /^on(?:Click|Select|Press|Open)$/;

/** What a person starts in a plugin is an effect. The app runs it, tells of it, and stops it with the plugin. */
export const pluginsByEffect = defineRule({
  create(context) {
    const file = fileOf(context);
    if (!IN_APP.test(file) || isForTests(file)) {
      return {};
    }
    const refuse = (node: ESTree.Node) => {
      context.report({
        node,
        message:
          "Plugins have no promises here. Give the app an effect: by `run` of an entry, by `useStart` or `useChanging`, or to a query by `asking`.",
      });
    };
    const visitFunction = (node: ESTree.ArrowFunctionExpression | ESTree.Function) => {
      if (node.async) {
        refuse(node);
      }
    };
    /** Lint knows an effect that nobody runs in `{ open(tab); }`, but not in `() => open(tab)`. */
    const visitHandler = (name: string, handler: ESTree.Node | null) => {
      if (
        HEARD.test(name) &&
        handler?.type === "ArrowFunctionExpression" &&
        handler.expression &&
        handler.body.type === "CallExpression"
      ) {
        context.report({
          node: handler,
          message:
            "Write it with braces: `() => { … }`. What it answers is lost, and it may be an effect to be started.",
        });
      }
    };
    return {
      JSXAttribute({ name, value }) {
        if (name.type === "JSXIdentifier" && value?.type === "JSXExpressionContainer") {
          visitHandler(name.name, value.expression);
        }
      },
      Property({ key, value }) {
        if (key.type === "Identifier") {
          visitHandler(key.name, value);
        }
      },
      ArrowFunctionExpression: visitFunction,
      FunctionDeclaration: visitFunction,
      FunctionExpression: visitFunction,
      TryStatement: refuse,
      NewExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "Promise") {
          refuse(node);
        }
      },
      MemberExpression(node) {
        const { object, property } = node;
        if (property.type !== "Identifier") {
          return;
        }
        if (
          property.name === "mutateAsync" ||
          (object.type === "Identifier" && PROMISED.get(object.name)?.test(property.name) === true)
        ) {
          refuse(node);
        }
      },
    };
  },
});
