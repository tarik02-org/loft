import { defineRule } from "vite-plus/lint/plugins";

const SUPPRESSES = /^\s*(?:(?:oxlint|eslint)-disable|@ts-(?:expect-error|ignore|nocheck))/;
const SAYS_WHY = /^\s*(?:oxlint-disable\S* .*\S\s+-- \S|@ts-expect-error \S)/;

/** What silences a check names it, and says after `--` why it does not hold there. */
export const suppressionSaysWhy = defineRule({
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (SUPPRESSES.test(comment.value) && !SAYS_WHY.test(comment.value)) {
            context.report({
              node: comment,
              message:
                "Mend what is found. If it does not hold here, name the rule and say why: `oxlint-disable-next-line <rule> -- <why>`.",
            });
          }
        }
      },
    };
  },
});
