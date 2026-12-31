// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { machine } from "./support/kits/checkouts.ts";
import { call, PIXEL, resultOf } from "./support/plain.ts";

/** The same pixel, as an animation of one picture. */
const ANIMATED = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACGFjVEwAAAABAAAAALQt6aAAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEAAQAAVirfMQAAAAxJREFUeJxjYGD4DwABAwEACInC7AAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

/** As compressed as a picture is, without anything that says what it is. */
const NOISE = (() => {
  let state = 1;
  return Uint8Array.from({ length: 60_000 }, () => {
    state = (state * 48_271) % 2_147_483_647;
    return state & 0xff;
  });
})();
const SAYS = "Not text: 59 KB, and no picture that can be shown";

const answerTo = (id: ThreadId, tool: string, input: Record<string, unknown>) =>
  Effect.map(say(id, call(tool, input)), resultOf);

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  const files = Effect.gen(function* () {
    const { env, cwd, fs } = yield* machine;
    const { id } = yield* thread([env]);
    const write = (name: string, bytes: Uint8Array) =>
      Effect.as(fs.writeFile(`${cwd}/${name}`, bytes), `${cwd}/${name}`);
    return { id, write };
  });

  it.effect("gives a picture to the agent as one, also an animated one, and whatever it is called", () =>
    Effect.gen(function* () {
      const { id, write } = yield* files;
      for (const [name, bytes] of [
        ["still.png", PIXEL],
        ["moving.png", ANIMATED],
        ["shot", PIXEL],
      ] as const) {
        const read = yield* answerTo(id, "read", { path: yield* write(name, bytes) });
        expect([name, read?.isError, read?.images?.length]).toEqual([name, false, 1]);
        expect(read?.text).not.toContain("IHDR");
      }
    }),
  );

  it.effect("says of other bytes what they are, in a line, wherever it is to begin", () =>
    Effect.gen(function* () {
      const { id, write } = yield* files;
      const path = yield* write("picked.png", NOISE);
      for (const more of [{}, { offset: 40 }, { offset: 2, limit: 3 }]) {
        const read = yield* answerTo(id, "read", { path, ...more });
        expect(read).toMatchObject({ isError: true, text: SAYS });
      }
    }),
  );

  it.effect("has a command that prints them say so too, and leaves what is text as it is", () =>
    Effect.gen(function* () {
      const { id, write } = yield* files;
      const path = yield* write("picked.png", NOISE);
      const printed = yield* answerTo(id, "bash", { command: `cat ${path}` });
      expect(printed?.text).toBe("What it printed is not text");
      const failed = yield* answerTo(id, "bash", { command: `cat ${path}; exit 3` });
      expect(failed?.text).toBe("What it printed is not text\n\nExit code 3");
      const text = yield* answerTo(id, "bash", { command: String.raw`printf 'caf\351 \033[1mopen\033[0m, as ever\n'` });
      expect(text?.text).toContain("open");
    }),
  );
});
