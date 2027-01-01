// @module-tag database
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { machine } from "./support/kits/checkouts.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

const answerTo = (id: ThreadId, tool: string, input: Record<string, unknown>) =>
  Effect.map(say(id, call(tool, input)), (items) => resultOf(items)?.text ?? "");
const scriptOf = (id: ThreadId, code: string) => answerTo(id, "codemode", { code });

const LINES = 60_000;
/** What `seq 1 60000` prints. */
const LENGTH = Array.from({ length: LINES }, (_, index) => `${index + 1}\n`).join("").length;
const CUT =
  /^\[Only the end is shown: (?<shown>\d+) of (?<all>\d+) characters\. All of it is in (?<path>\S+) at `workspace`/;

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("says how much a command printed, and where all of it is, wherever it ran and however it ended", () =>
    Effect.gen(function* () {
      const { env } = yield* machine;
      const { id } = yield* thread([env]);
      for (const more of [{}, { at: "workspace" }, { failing: true }]) {
        const { failing = false, ...at } = more as { readonly failing?: boolean; readonly at?: string };
        const command = `seq 1 ${LINES}${failing ? "; exit 3" : ""}`;
        const text = yield* answerTo(id, "bash", { ...at, command });
        const { shown, all, path } = CUT.exec(text)?.groups ?? {};
        expect(Number(all)).toBe(LENGTH);
        expect(Number(shown)).toBeLessThan(50_000);
        expect(text.trimEnd().endsWith(failing ? "60000\n\nExit code 3" : "60000")).toBe(true);
        const kept = yield* answerTo(id, "bash", { at: "workspace", command: `head -n 2 ${path}; wc -l < ${path}` });
        expect(kept.split(/\s+/)).toEqual(["1", "2", `${LINES}`]);
      }
    }),
  );

  it.effect("gives a script all that a command printed and that a file has, or tells it that this is too much", () =>
    Effect.gen(function* () {
      const { env, cwd, write } = yield* machine;
      const { id } = yield* thread([env]);
      yield* write("tides.txt", "high\n".repeat(LINES));
      yield* write("years.txt", "high tide\n".repeat(LINES * 2));
      const counted = (made: string) => scriptOf(id, `return (${made}).trimEnd().split("\\n").length;`);
      expect(yield* counted(`(await tools.bash({ command: "seq 1 ${LINES}" })).output`)).toBe(`${LINES}`);
      expect(yield* counted(`await tools.read({ path: "${cwd}/tides.txt" })`)).toBe(`${LINES}`);
      expect(yield* counted(`await tools.read({ path: "${cwd}/years.txt" })`)).toContain("read it in parts");
      const part = `await tools.read({ path: "${cwd}/years.txt", offset: 5, limit: ${LINES / 2} })`;
      expect(yield* counted(part)).toBe(`${LINES / 2}`);
    }),
  );

  it.effect("tells how to read all of what a thread shows a part of, of messages, calls and what they answered", () =>
    Effect.gen(function* () {
      const { id } = yield* thread([]);
      const words = `= ${"the tide ".repeat(900)}is in`;
      const command = `echo ${"rope ".repeat(900)}and an anchor`;
      yield* say(id, words);
      const asked = (yield* say(id, call("bash", { command }))).map(({ position }) => position);
      const read = (more: Record<string, unknown>) => answerTo(id, "read_thread", more);
      const around = yield* read({ position: asked[0], around: 4 });
      const cuts = [
        ...around.matchAll(/\[\d+ more characters: `read_thread` at (\d+) with `around: 0` has all of it\]/g),
      ];
      // Both messages, the answer that repeats the first, the call, and what it printed.
      expect(cuts.length).toBeGreaterThanOrEqual(5);
      expect(around).not.toContain("and an anchor");
      const whole = yield* Effect.forEach([...new Set(cuts.map(([, position]) => Number(position)))], (position) =>
        read({ position, around: 0 }),
      );
      for (const text of whole) {
        expect(text).toMatch(/is in|and an anchor/);
        expect(text).not.toContain("more characters");
      }
    }),
  );

  it.effect("shows the last items of a long thread whole, and says where what was before begins", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* thread([]);
      for (const name of ["first", "second", "third", "fourth"]) {
        yield* say(id, `= ${`${name} `.repeat(1500)}`);
      }
      const other = yield* thread([], projectId);
      const text = yield* answerTo(other.id, "read_mention", { link: `loft:thread/${id}` });
      const [, position] = /\[Only the end is shown\. `read_thread` at (\d+) has what was before/.exec(text) ?? [];
      expect(text).toContain("fourth");
      expect(text).not.toContain("first first");
      const before = yield* answerTo(other.id, "read_thread", {
        thread: `loft:thread/${id}`,
        position: Number(position),
        around: 0,
      });
      expect(before).toMatch(/(?:first|second|third) /);
    }),
  );
});
