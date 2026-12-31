import * as NodeServices from "@effect/platform-node/NodeServices";
import { PluginStyles, STYLES_FILE } from "@loft/domain/PluginBuild";
import { classesIn } from "@loft/plugin-build/classesIn";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { Plugin } from "vite-plus";

const encodeStyles = Schema.encodeSync(PluginStyles);

/** The definitions that the app's classes are made by, and no rules of their own; then the classes, sorted as always. */
const definitions = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const read = (name: string) =>
    Effect.flatMap(path.fromFileUrl(new URL(import.meta.resolve(name))), (file) => fs.readFileString(file));
  const texts = yield* Effect.forEach(["tailwindcss/theme.css", "@loft/ui/theme.css", "@loft/ui/prose.css"], read);
  return [
    "@layer theme, base, components, utilities;",
    ...texts.map((text) => `@media reference {\n${text}\n}`),
    "@layer utilities {\n@tailwind utilities;\n}",
  ].join("\n");
});

/** What the styles of plugins are made with that did not come with Loft: the server makes one sheet of all. */
export const pluginStyles = (): Plugin => ({
  name: "loft:plugin-styles",
  generateBundle() {
    return Effect.gen({ self: this }, function* () {
      const path = yield* Path.Path;
      const folders = yield* Effect.forEach(
        ["../src", "../../ui/src", "../../plugin/src", "../../../plugins"],
        (place) => path.fromFileUrl(new URL(place, import.meta.url)),
      );
      const source = encodeStyles({ css: yield* definitions, classes: classesIn(folders) });
      this.emitFile({ type: "asset", fileName: STYLES_FILE, source });
    }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
  },
});
