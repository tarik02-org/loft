import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, onImports } from "./imports.ts";

/** For which Effect has services, so that no file imports them, whatever it is for: also not for their types. */
const REPLACED: ReadonlyMap<string, string> = new Map([
  ["path", "Path"],
  ["url", "Path.toFileUrl and Path.fromFileUrl"],
  ["fs", "FileSystem"],
  ["os", "FileSystem and Config"],
  ["util", "Effect.callback and Formatter"],
  ["events", "Stream and Effect.callback"],
  ["stream", "Stream"],
  ["timers", "Effect.sleep and Schedule"],
  ["child_process", "ChildProcess"],
]);
const ADAPTER = /\/(?:adapters\/|Node[A-Z][^/]*$)/;

/** What there is nothing in Effect for is opened by a file that says so: `Node….ts`, or one in a folder `adapters`. */
export const nodeInAdapters = defineRule({
  create(context) {
    const isAdapter = ADAPTER.test(fileOf(context));
    return onImports(({ node, from, isOfTypes }) => {
      const [name = ""] = from.replace(/^node:/, "").split("/");
      const instead = REPLACED.get(name);
      if (instead !== undefined) {
        context.report({ node, message: `Use ${instead} of Effect.` });
      } else if (!isAdapter && (name === "crypto" || (from.startsWith("node:") && !isOfTypes))) {
        context.report({
          node,
          message:
            name === "crypto"
              ? "Use effect/crypto. What it has not is a service of ours, with its layer in an adapter."
              : "Use an Effect platform service. What Effect has not is opened in a file `Node….ts`, or in a folder `adapters`, with as little else in it as can be.",
        });
      }
    });
  },
});
