import { defineRule } from "vite-plus/lint/plugins";

import { fileOf } from "./imports.ts";

const TEST = /\.test\.tsx?$/;
const RUNS = new Set(["runPromise", "runPromiseExit"]);

/** A test is an effect that `@effect/vitest` runs. A library that wants promises gets them by `runPromiseWith`. */
export const testsAreEffects = defineRule({
  create(context) {
    if (!TEST.test(fileOf(context))) {
      return {};
    }
    return {
      MemberExpression({ object, property }) {
        if (
          object.type === "Identifier" &&
          object.name === "Effect" &&
          property.type === "Identifier" &&
          RUNS.has(property.name)
        ) {
          context.report({ node: property, message: "Write the test as an effect, with `it.effect` or `it.live`." });
        }
      },
    };
  },
});
