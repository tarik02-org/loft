import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, onImports } from "./imports.ts";

const OF_THE_APP = /^@loft\/(?!(?:domain|ui|utils)\/)|^@tanstack\/react-router(?:\/|$)/;

/** What `@loft/ui` draws is told to it. So plugins, the desktop app and the app can all have it. */
export const uiByItself = defineRule({
  create(context) {
    if (!fileOf(context).startsWith("packages/ui/")) {
      return {};
    }
    return onImports(({ node, from }) => {
      if (OF_THE_APP.test(from)) {
        context.report({
          node,
          message:
            "@loft/ui knows nothing of the app, its pages or plugins. Take what is needed as a property, or put this where the app is.",
        });
      }
    });
  },
});
