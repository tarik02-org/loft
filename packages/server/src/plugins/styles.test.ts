import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { OwnApp } from "../updates/OwnApp.ts";
import { makeStyles } from "./styles.ts";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const css = "@theme { --spacing: 1px; --breakpoint-sm: 40rem; } @layer utilities { @tailwind utilities; }";

/** The names in the sheet, in their order. */
const namesIn = (sheet: string) =>
  [...sheet.matchAll(/^ *\.((?:\\.|[\w-])+) \{/gm)].map(([, name = ""]) => name.replaceAll("\\", ""));

it.live("puts classes of plugins among those of the app, where they decide as they would there", () =>
  Effect.gen(function* () {
    const sheets = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(
        `${folder}/plugin-styles.json`,
        encode({ css, classes: ["mt-4", "sm:mt-0", "no-class"] }),
      );
      const both = Effect.flatMap(makeStyles(), (styles) => Effect.all([styles([]), styles(["mt-9", "hidden"])]));
      return yield* Effect.provide(both, Layer.mock(OwnApp, { root: () => folder, name: () => undefined }));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
    expect(sheets.map(namesIn)).toEqual([
      ["mt-4", "sm:mt-0"],
      ["mt-4", "mt-9", "hidden", "sm:mt-0"],
    ]);
  }),
);
