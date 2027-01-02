import { builtIn } from "@loft/client/appearance/builtInThemes";
import type { Mode } from "@loft/domain/Theme";
import { diagramOf, prepare } from "@loft/ui/diagramOf";
import { colorsOf, pictureOf } from "@loft/ui/diagramPicture";
import { propertiesOf } from "@loft/ui/themeProperties";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";

/** A little less than a text of these pages has, as some get wider than they may. */
const WIDTH = 630;
const FONT = "@fontsource-variable/golos-text/files/golos-text-latin-wght-normal.woff2";

const { look } = builtIn("loft");
const { "--font-sans": font = "" } = propertiesOf(look, "light");
const colorsIn = (mode: Mode) => colorsOf((name) => propertiesOf(look, mode)[name] ?? "");

export interface Picture {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly says: string;
}

export class NoDiagram extends Schema.TaggedError<NoDiagram>()("NoDiagram", { message: Schema.String }) {}

/** Draws diagrams for the pages, which have no script that could. */
export const makeDiagrams = Effect.fn("makeDiagrams")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const letters = yield* fs.readFile(yield* path.fromFileUrl(new URL(import.meta.resolve(FONT))));
  const styles = [
    `@font-face{font-family:"Golos Text Variable";font-weight:400 900;src:url(data:font/woff2;base64,${Base64.encode(letters)})}`,
    colorsIn("light"),
    `@media (prefers-color-scheme:dark){${colorsIn("dark")}}`,
  ].join("");

  return (source: string): Effect.Effect<Picture, NoDiagram> =>
    Effect.tryPromise({
      try: () =>
        prepare(source).then(() => {
          const drawn = diagramOf(source, { width: WIDTH, font, size: look.message });
          const { width, height, says } = drawn;
          return { svg: pictureOf(drawn, styles), width, height, says };
        }),
      catch: (error) => new NoDiagram({ message: String(error) }),
    });
});
