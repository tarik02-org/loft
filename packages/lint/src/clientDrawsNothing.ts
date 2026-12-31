import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, onImports } from "./imports.ts";

/** What also runs without a page. */
export const CLIENT =
  /^(?:packages\/client\/src|(?:packages\/plugin|plugins\/[^/]+)\/src\/client)\/(?!.*\.test\.tsx?$)/;
/** Of `@loft/plugin`, `client/`, what both halves have, and the modules of `host/` that draw nothing. */
const DRAWS =
  /^@loft\/(?:ui|plugin-[a-z-]+\/web|plugin\/(?!client\/|host\/(?:ask|clientContexts|services|viewValues)$)[^/]+\/)|^(?:\.\.\/)+(?:web|kit)\/|^(?:lucide-react|react-dom)(?:\/|$)/;

/** `@loft/client`, and what plugins have in `client`, also runs where Loft is drawn in another way. */
export const clientDrawsNothing = defineRule({
  create(context) {
    if (!CLIENT.test(fileOf(context))) {
      return {};
    }
    return onImports(({ node, from }) => {
      if (DRAWS.test(from)) {
        context.report({
          node,
          message: "What is in `client` also runs where Loft is drawn in another way. Its look is in `web`.",
        });
      }
    });
  },
});
