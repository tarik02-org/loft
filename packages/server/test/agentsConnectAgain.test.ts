// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Terminals } from "../src/terminals/Terminals.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
const SERVER = `"${process.execPath}" "${pathname}"`;
const decodeWhere = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ cwd: Schema.String, pid: Schema.Int, TIDE: Schema.NullOr(Schema.String) })),
);

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has a server that an agent connected after a restart, and starts it for the next call", () =>
    Effect.gen(function* () {
      const { created, cwd } = yield* onServer(
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          return { created: yield* thread([env]), cwd: env.cwd };
        }),
      );
      const does = Effect.fnUntraced(function* (name: string, given: Record<string, unknown> = {}) {
        const result = resultOf(yield* onServer(say(created.id, call(name, given))));
        expect(result?.isError === true ? result.text : "").toBe("");
        return result?.text ?? "";
      });
      const where = Effect.flatMap(does("tides__where"), decodeWhere);
      const log = onServer(
        Effect.gen(function* () {
          const terminals = yield* Terminals;
          const all = (yield* terminals.commands(created)).filter(({ title }) => title === "tides (MCP)");
          return yield* Effect.forEach(all, ({ id, state }) =>
            Effect.map(terminals.text(id), (text) => ({ state, text })),
          );
        }),
      );
      yield* does("connect_mcp", { name: "tides", command: SERVER, folder: cwd, variables: { TIDE: "high" } });
      const before = yield* where;
      yield* restart();
      yield* Effect.try(() => process.kill(before.pid, 0)).pipe(
        Effect.isSuccess,
        waitUntil(`the end of ${before.pid}`, (lives) => !lives),
      );
      const after = yield* where;
      // What it prints comes to the terminal a moment after its answer.
      const [one, ...others] = yield* log.pipe(
        waitUntil("both of its beginnings in the terminal", ([first]) => first?.text.split("It begins").length === 3),
      );
      yield* does("connect_mcp", { name: "tides" });
      const again = yield* where;
      expect(before).toEqual({ cwd, pid: before.pid, TIDE: "high" });
      expect(after).toEqual({ ...before, pid: after.pid });
      expect(again).toEqual({ ...before, pid: again.pid });
      expect(new Set([before.pid, after.pid, again.pid]).size).toBe(3);
      // It goes on in the terminal that it had.
      expect(others).toEqual([]);
      expect(one).toMatchObject({ state: "running" });
    }),
  );
});
