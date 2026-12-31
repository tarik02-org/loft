import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, onImports, targetOf } from "./imports.ts";

const PACKAGE = /^(?:packages|plugins)\/[^/]+\//;

/** What a package has for others is in its `exports`, and what it takes in its `dependencies`. A way around has neither. */
export const packageByName = defineRule({
  create(context) {
    const file = fileOf(context);
    const [own] = PACKAGE.exec(file) ?? [];
    if (own === undefined) {
      return {};
    }
    return onImports(({ node, from }) => {
      const target = from.startsWith(".") ? targetOf(file, from) : own;
      // Which version a package has is nowhere else.
      if (!target.startsWith(own) && PACKAGE.test(target) && !target.endsWith("/package.json")) {
        context.report({ node, message: "Import another package by its name." });
      }
    });
  },
});
