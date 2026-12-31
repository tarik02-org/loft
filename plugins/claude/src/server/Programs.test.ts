import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { makePrograms } from "./Programs.ts";

it.effect("ends a program that has rested for five minutes, and none that has something to do", () =>
  Effect.gen(function* () {
    const programs = yield* makePrograms(4);
    const ended: Array<string> = [];
    const endOf = (name: string) => Effect.sync(() => void ended.push(name));
    const [resting, working] = [endOf("resting"), endOf("working")];
    yield* programs.rests(resting);
    yield* programs.rests(working);
    yield* TestClock.adjust("4 minutes");
    programs.works(working);
    expect(ended).toEqual([]);
    yield* TestClock.adjust("20 minutes");
    expect(ended).toEqual(["resting"]);
  }),
);
