import { expect, it } from "@effect/vitest";
import { ServerAway } from "@loft/plugin/client/ask";
import * as Effect from "effect/Effect";

import { makeAsOne } from "#/connection/asOne.ts";

const lost = Effect.fail(new ServerAway({ cause: "lost" }));

/** Sends from places, and tells which identity each had. */
const sending = () => {
  const asOne = makeAsOne();
  const names: Array<string> = [];
  return {
    names,
    send: <E = never>(place: string, content: unknown, answer: Effect.Effect<string, E> = Effect.succeed("taken")) =>
      asOne(place, content, (newId) => {
        names.push(newId);
        return answer;
      }),
  };
};

it.effect("is the same message when it is sent again as it came back, and nobody knows whether it arrived", () =>
  Effect.gen(function* () {
    const { names, send } = sending();
    const away = Effect.flip(send("thread a", { text: "go on" }, lost));
    expect((yield* away).message).toContain("isn't responding");
    expect((yield* away).message).toContain("isn't responding");
    yield* send("thread a", { text: "go on" });
    expect(new Set(names).size).toBe(1);
    // Said once more, it is meant once more.
    yield* send("thread a", { text: "go on" });
    expect(new Set(names).size).toBe(2);
  }),
);

it.effect("is another one if something in it was changed, or if it is sent elsewhere", () =>
  Effect.gen(function* () {
    const { names, send } = sending();
    yield* Effect.flip(send("thread a", { text: "go on" }, lost));
    yield* send("thread b", { text: "go on" });
    yield* send("thread a", { text: "go on, please" });
    yield* send("thread a", { text: "go on" });
    expect(new Set(names).size).toBe(4);
  }),
);

it.effect("is another one after the server has refused it, as nothing was stored then", () =>
  Effect.gen(function* () {
    const { names, send } = sending();
    const refused = yield* Effect.flip(send("thread a", { text: "hello" }, Effect.fail({ message: "No model" })));
    expect(refused.message).toBe("No model");
    yield* send("thread a", { text: "hello" });
    expect(new Set(names).size).toBe(2);
  }),
);
