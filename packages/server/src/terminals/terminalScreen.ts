import { GhosttyCore } from "@wterm/ghostty";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** How many columns and rows a terminal has. */
export interface Size {
  readonly cols: number;
  readonly rows: number;
}

/** What a person sees in a terminal, as text. */
export interface Picture {
  /** Its rows, without empty ones at the end. What is drawn inverse is between `⟦` and `⟧`. */
  readonly text: string;
  /** From 1; none while it is hidden. */
  readonly cursor: { readonly row: number; readonly column: number } | null;
  /** Whether a program has the whole screen for itself, such as an editor. */
  readonly isAlternate: boolean;
}

/** As the core has them in the flags of a cell. */
const INVERSE = 0x20;
const INVISIBLE = 0x40;

/** Without a mark where there is nothing but spaces: many programs draw their cursor so. */
const marked = (text: string): string => text.replace(/^(\s*)(\S|\S.*\S)(\s*)$/su, "$1⟦$2⟧$3");

const rowOf = (core: GhosttyCore, row: number): string => {
  const parts: Array<{ readonly isInverse: boolean; text: string }> = [];
  for (let column = 0; column < core.getCols(); column += 1) {
    const { char, chars, flags, width, spacerHead } = core.getCell(row, column);
    if (width === 0 || spacerHead === true) {
      continue;
    }
    const isInverse = (flags & INVERSE) !== 0;
    const text = char === 0 || (flags & INVISIBLE) !== 0 ? " " : (chars ?? String.fromCodePoint(char));
    const last = parts.at(-1);
    if (last?.isInverse === isInverse) {
      last.text += text;
    } else {
      parts.push({ isInverse, text });
    }
  }
  return parts
    .map(({ isInverse, text }) => (isInverse ? marked(text) : text))
    .join("")
    .trimEnd();
};

/** Draws terminals as the app does, with the same core, and without a page. */
export const makeScreens = Effect.fn("makeScreens")(function* () {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // The core fetches its code, and Node fetches no files.
  const wasmPath = yield* Effect.cached(
    path.fromFileUrl(new URL(import.meta.resolve("@wterm/ghostty/ghostty-vt.wasm"))).pipe(
      Effect.flatMap((file) => files.readFile(file)),
      Effect.map((bytes) => `data:application/wasm;base64,${Base64.encode(bytes)}`),
      Effect.orDie,
    ),
  );
  /** One that is empty, until the scope closes. */
  return Effect.fnUntraced(function* ({ cols, rows }: Size) {
    const options = { wasmPath: yield* wasmPath, scrollbackLines: 0, imageStorageLimit: 0 };
    const core = yield* Effect.acquireRelease(
      Effect.promise(() => GhosttyCore.load(options)),
      (loaded) =>
        Effect.sync(() => {
          loaded.dispose();
        }),
    );
    core.init(cols, rows);
    return {
      take: (bytes: Uint8Array): void => {
        core.writeRaw(bytes);
      },
      picture: (): Picture => {
        const { row, col, visible } = core.getCursor();
        return {
          text: Array.from({ length: core.getRows() }, (_, at) => rowOf(core, at))
            .join("\n")
            .trimEnd(),
          cursor: visible ? { row: row + 1, column: col + 1 } : null,
          isAlternate: core.usingAltScreen(),
        };
      },
      /** What the program in it has asked of the keyboard. */
      wants: () => ({ isApplication: core.cursorKeysApp(), isPasteMarked: core.bracketedPaste() }),
    };
  });
});
export type Screens = Effect.Success<ReturnType<typeof makeScreens>>;
