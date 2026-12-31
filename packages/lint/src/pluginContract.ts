import { CONTRACT, EFFECT } from "@loft/plugin/contract";
import { defineRule } from "vite-plus/lint/plugins";

import { fileOf, isForTests, onImports } from "./imports.ts";

const MODULES: ReadonlyMap<string, ReadonlyArray<string>> = new Map(Object.entries(CONTRACT));

const refusal = (name: string, module: string, isFree: boolean): string | undefined => {
  if (name === "plugin") {
    return module.startsWith("host/")
      ? "This is for the server and the app, which run plugins. A plugin has server/, client/, web/ and kit/."
      : undefined;
  }
  if (isFree) {
    return undefined;
  }
  if (name === "ui" && module === "toasts") {
    return "What came of something that a person has started is told by its pipe: `tell` and `orTell` of @loft/plugin/client/tell.";
  }
  if (name.startsWith("plugin-")) {
    return module.startsWith("contract/") ? undefined : "What a plugin has for others is in its `contract/`.";
  }
  return MODULES.get(name)?.includes(module) === true
    ? undefined
    : `Plugins may import only what packages/plugin/src/contract.ts has of @loft/${name}. Add it there if it is to be for all of them.`;
};

const IN_APP: ReadonlySet<string> = new Set(EFFECT.everywhere);
const IN_SERVER: ReadonlySet<string> = new Set([...EFFECT.everywhere, ...EFFECT.server]);

/** Of Effect a plugin may have what Loft shares with its file, or the file could not be built. */
const refusalOfEffect = (file: string, module: string): string | undefined => {
  const isInApp = /^plugins\/[^/]+\/src\/(?:client|web)\//.test(file);
  return (isInApp ? IN_APP : IN_SERVER).has(module)
    ? undefined
    : `Loft does not share effect/${module} with the ${isInApp ? "app's" : "server's"} half of a plugin. Add it to EFFECT in packages/plugin/src/contract.ts if it is to be there.`;
};

export const pluginContract = defineRule({
  create(context) {
    const file = fileOf(context);
    if (/^packages\/[^/]+\/src\//.test(file) && !isForTests(file)) {
      return onImports(({ node, from }) => {
        if (from.startsWith("@loft/plugin-") && !from.startsWith("@loft/plugin-build/")) {
          context.report({
            node,
            message:
              "Loft knows no plugin by its name, as another one may be in its place. Make an opening that plugins add to.",
          });
        }
      });
    }
    if (!file.startsWith("plugins/")) {
      return {};
    }
    // These may take more of Loft than plugins may.
    const isFree = isForTests(file) || /^plugins\/[^/]+\/scripts\//.test(file);
    return onImports(({ node, from, isOfTypes }) => {
      if (from.startsWith("effect/") && !isFree && !isOfTypes) {
        const ofEffect = refusalOfEffect(file, from.slice("effect/".length));
        if (ofEffect !== undefined) {
          context.report({ node, message: ofEffect });
        }
        return;
      }
      const [, name, module = ""] = /^@loft\/([^/]+)\/?(.*)$/.exec(from) ?? [];
      const message = name === undefined ? undefined : refusal(name, module, isFree);
      if (message !== undefined) {
        context.report({ node, message });
      }
    });
  },
});
