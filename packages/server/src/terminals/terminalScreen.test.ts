import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeScreens } from "./terminalScreen.ts";

const pictureOf = (printed: string, size = { cols: 20, rows: 4 }) =>
  Effect.gen(function* () {
    const screen = yield* (yield* makeScreens())(size);
    screen.take(new TextEncoder().encode(printed));
    return { ...screen.picture(), ...screen.wants() };
  }).pipe(Effect.scoped);

layer(NodeServices.layer)("the screen of a terminal", (it) => {
  it.effect("has what stands there in the end, and not all that was printed", () =>
    Effect.gen(function* () {
      expect(yield* pictureOf("10%\r50%\r100%\r\ndone 漢字\u001B[31m!\u001B[0m\r\n> ")).toMatchObject({
        text: "100%\ndone 漢字!\n>",
        cursor: { row: 3, column: 3 },
        isAlternate: false,
      });
      expect((yield* pictureOf("a\r\nb\r\nc\r\nd\r\ne")).text).toBe("b\nc\nd\ne");
    }),
  );

  it.effect("marks what is drawn inverse, such as the chosen row of a menu, and no colors", () =>
    Effect.gen(function* () {
      const menu =
        "  apples\r\n\u001B[7m  pears   \u001B[0m\r\n\u001B[1;34mplums\u001B[0m\r\n< \u001B[7mYes\u001B[0m > \u001B[7m \u001B[0m";
      expect((yield* pictureOf(menu)).text).toBe("  apples\n  ⟦pears⟧\nplums\n< ⟦Yes⟧ >");
    }),
  );

  it.effect("tells of a program that has the whole screen, and what it wants of the keyboard", () =>
    Effect.gen(function* () {
      const editor = "before\u001B[?1049h\u001B[H\u001B[?1h\u001B[?2004h\u001B[?25lnotes";
      expect(yield* pictureOf(editor)).toEqual({
        text: "notes",
        cursor: null,
        isAlternate: true,
        isApplication: true,
        isPasteMarked: true,
      });
      expect(yield* pictureOf(`${editor}\u001B[?1049l\u001B[?25h`)).toMatchObject({
        text: "before",
        isAlternate: false,
      });
    }),
  );

  it.effect("does not have what a program has hidden", () =>
    Effect.gen(function* () {
      expect((yield* pictureOf("code \u001B[8m1234\u001B[0m.")).text).toBe("code     .");
    }),
  );
});
