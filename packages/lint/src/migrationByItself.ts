import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, onImports } from "./imports.ts";

const MIGRATION = /^packages\/server\/src\/database\/migrations\/|^plugins\/[^/]+\/src\/server\/migrations\.ts$/;
const STAYS = /^(?:effect|@effect\/[^/]+|@loft\/utils)\/|^\.\//;

/** What a migration did must not change with the code of today. */
export const migrationByItself = defineRule({
  create(context) {
    if (!MIGRATION.test(fileOf(context))) {
      return {};
    }
    return onImports(({ node, from, isOfTypes }) => {
      if (!isOfTypes && !STAYS.test(from)) {
        context.report({
          node,
          message:
            "A migration has all that it needs in itself, or beside it: only Effect and @loft/utils stay as they are.",
        });
      }
    });
  },
});
