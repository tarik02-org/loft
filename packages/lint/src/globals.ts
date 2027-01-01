import type { Context } from "vite-plus/lint/plugins";
import { defineRule } from "vite-plus/lint/plugins";

import { CLIENT } from "./clientDrawsNothing.ts";
import { fileOf, isForTests } from "./imports.ts";

const TIMERS = "Use Effect timers in a fiber that can be interrupted. Effects of React have those of `window`.";
const CODES = "Make addresses with @loft/utils/UrlPath, and read and write their codes with @loft/utils/PercentCode.";
/** The compiler of what knows no page knows none of these, unless the types of a library bring them along. */
const OF_PAGES = "This also runs without a page. What `@loft/client` needs of its place is in `Place`.";

const REFUSED: ReadonlyMap<string, string> = new Map([
  ["setTimeout", TIMERS],
  ["clearTimeout", TIMERS],
  ["setImmediate", TIMERS],
  ["queueMicrotask", TIMERS],
  ["encodeURIComponent", CODES],
  ["decodeURIComponent", CODES],
  ["encodeURI", CODES],
  ["decodeURI", CODES],
  ["window", OF_PAGES],
  ["document", OF_PAGES],
  ["navigator", OF_PAGES],
  ["location", OF_PAGES],
  ["localStorage", OF_PAGES],
  ["sessionStorage", OF_PAGES],
  ["process", OF_PAGES],
]);

export const globalReferences = (context: Context) => {
  const { through = [], variables = [] } = context.sourceCode.scopeManager.globalScope ?? {};
  // Those of the language itself are variables that nobody defines, and all others lead nowhere.
  const ofLanguage = variables.filter(({ defs }) => defs.length === 0).flatMap(({ references }) => references);
  return [...through, ...ofLanguage];
};

/** Names that are there without an import, and that something of ours or of Effect stands for. */
export const globals = defineRule({
  create(context) {
    const file = fileOf(context);
    const isClient = CLIENT.test(file);
    // A test may say for itself what an address has to be.
    const hasCodes = file !== "packages/utils/src/PercentCode.ts" && !isForTests(file);
    const isRefused = (message: string | undefined) =>
      message === OF_PAGES ? isClient : message === CODES ? hasCodes : true;
    return {
      Program() {
        for (const { identifier } of globalReferences(context)) {
          const message = REFUSED.get(identifier.name);
          if (message !== undefined && isRefused(message)) {
            context.report({ node: identifier, message });
          }
        }
      },
    };
  },
});
