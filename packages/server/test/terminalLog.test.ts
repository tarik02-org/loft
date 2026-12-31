import { CallId } from "@loft/domain/CallId";
import { threadOf } from "@loft/domain/testing/threads";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { Terminals } from "../src/terminals/Terminals.ts";
import { anotherTerminals, localHere, TerminalsHere } from "./support/kits/terminalsHere.ts";
import { projectIn } from "./support/threads.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a log in a terminal", (it) => {
  const ground = Effect.gen(function* () {
    const { id: projectId } = yield* projectIn(null);
    const thread = threadOf(crypto.randomUUID(), { projectId });
    const environment = yield* localHere;
    return {
      thread,
      callId: CallId.make("connect"),
      environment,
      title: "tides",
      hidden: [Redacted.make("low-water")],
    };
  });

  it.effect("shows what it is handed without what is hidden, and goes on in the same one for the same call", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const options = yield* ground;
      const shown = Effect.gen(function* () {
        const [one] = yield* terminals.commands(options.thread);
        const terminal = yield* Effect.fromNullishOr(one);
        return {
          id: terminal.id,
          state: terminal.state,
          exitCode: terminal.exitCode,
          text: yield* terminals.text(terminal.id),
        };
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const log = yield* terminals.log(options);
          log.take(bytes("one low-water\ntwo\n"));
          yield* shown.pipe(waitUntil("both lines", ({ text }) => text.includes("two")));
          log.ended(3);
        }),
      );
      const first = yield* shown;
      yield* Effect.scoped(Effect.map(terminals.log(options), ({ say }) => say("again")));
      const second = yield* shown;
      expect(first).toMatchObject({ state: "exited", exitCode: 3 });
      expect(first.text).toMatch(/^one \S*\ntwo\n$/);
      expect(first.text).not.toContain("low-water");
      expect(second).toMatchObject({ id: first.id, state: "exited", exitCode: null });
      expect(second.text).toBe(`${first.text}[Loft: again]\n`);
    }),
  );

  it.effect("takes nothing that is typed, and ends as a person closes it", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const options = yield* ground;
      yield* terminals.log(options);
      const [one] = yield* terminals.commands(options.thread);
      const { id } = yield* Effect.fromNullishOr(one);
      expect(yield* terminals.write(id, { _tag: "Input", data: "y" })).toBe(false);
      yield* terminals.close(id);
      expect(yield* terminals.get(id)).toMatchObject({ state: "exited" });
      // Another server finds nothing to go on with.
      yield* anotherTerminals;
      expect(yield* terminals.get(id)).toMatchObject({ state: "exited" });
    }),
  );
});
