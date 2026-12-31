import { defineRule } from "vite-plus/lint/plugins";

const ASKS =
  /\b(?:(?:now|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\s*\(\s*\)|current_(?:timestamp|date|time)\b|localtime(?:stamp)?\b)/i;

/** Two clocks, that of Loft and that of the database, differ on two machines, and a test can turn only one of them. */
export const timeFromClock = defineRule({
  create(context) {
    return {
      TaggedTemplateExpression({ tag, quasi }) {
        if (tag.type === "Identifier" && tag.name === "sql" && quasi.quasis.some(({ value }) => ASKS.test(value.raw))) {
          context.report({
            // Where it begins, as a comment within it would be a part of the statement.
            node: tag,
            message:
              "This asks the database for the time. Give it that of Clock, with `now` of @loft/database/time. What one server at a time holds has `databaseNow`.",
          });
        }
      },
    };
  },
});
