import { EnvironmentId } from "@loft/domain/Environment";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { Changes } from "../changes/Changes.ts";
import { ComputerStore } from "./ComputerStore.ts";
import { makeOpenComputers, newLink } from "./openComputers.ts";

const [HARBOUR, PIER, QUAY] = ["harbour", "pier", "quay"].map((name) => EnvironmentId.make(name)) as [
  EnvironmentId,
  EnvironmentId,
  EnvironmentId,
];

it.effect("leaves a computer alone that comes while Loft asks which of the others were removed", () =>
  Effect.gen(function* () {
    const removed = new Set<EnvironmentId>();
    const [isAsked, mayAnswer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    let isSlow = false;
    const open = yield* makeOpenComputers(Effect.void, { offer: () => Effect.void }).pipe(
      Effect.provide([
        Layer.mock(Changes, { server: "this one", topics: Stream.never }),
        Layer.mock(ComputerStore, {
          seen: () => Effect.void,
          still: (ids) =>
            Effect.gen(function* () {
              const found = new Set(ids.filter((id) => !removed.has(id)));
              if (isSlow) {
                isSlow = false;
                yield* Deferred.succeed(isAsked, undefined);
                yield* Deferred.await(mayAnswer);
              }
              return found;
            }),
        }),
      ]),
    );
    const told = new Map<EnvironmentId, Array<string>>();
    const comes = (id: EnvironmentId) => {
      const words: Array<string> = [];
      told.set(id, words);
      const link = newLink({
        say: ({ type }) => words.push(type),
        send: () => {},
        end: Effect.void,
        ports: undefined,
        reaches: false,
        traceless: undefined,
        home: undefined,
        vitals: undefined,
        daemon: undefined,
      });
      return open.enter(id, { key: id }, link);
    };
    yield* comes(HARBOUR);
    yield* comes(PIER);

    removed.add(PIER);
    isSlow = true;
    const dismissing = yield* Effect.forkChild(open.dismiss, { startImmediately: true });
    yield* Deferred.await(isAsked);
    yield* comes(QUAY);
    yield* Deferred.succeed(mayAnswer, undefined);
    yield* Fiber.join(dismissing);

    expect([HARBOUR, PIER, QUAY].map(open.has)).toEqual([true, false, true]);
    expect(told.get(PIER)).toEqual(["welcome", "remove"]);
    expect(told.get(QUAY)).toEqual(["welcome"]);
  }).pipe(Effect.scoped),
);
