import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { beforeAll, beforeEach, expect, it } from "@effect/vitest";

import { ConnectionLost, runIn } from "#/connection/place.ts";
import type { SentAnswer } from "#/connection/place.ts";
import { unlessStuck, upload, uploadInPieces } from "#/connection/uploading.ts";
import { placeOf } from "#/testing/place.ts";

/** A file on its way: what the test says of it, and what became of it. */
const sending = Effect.fnUntraced(function* (size: number) {
  const answer = yield* Deferred.make<string>();
  let tell: ((sent: number) => void) | undefined;
  let isStopped = false;
  const fiber = yield* Effect.forkChild(
    unlessStuck(size, (onProgress) => {
      tell = onProgress;
      return Deferred.await(answer).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            isStopped = true;
          }),
        ),
      );
    }).pipe(Effect.match({ onSuccess: (said) => said, onFailure: ({ message }) => message })),
    { startImmediately: true },
  );
  return {
    // The clock goes on only after what follows from it is done.
    sent: (part: number) =>
      Effect.andThen(
        Effect.sync(() => {
          tell?.(part);
        }),
        Effect.repeat(Effect.yieldNow, { times: 20 }),
      ),
    answers: Deferred.succeed(answer, "kept"),
    end: Fiber.join(fiber),
    isOver: Effect.sync(() => fiber.pollUnsafe() !== undefined),
    isStopped: () => isStopped,
  };
});

const GIGABYTE = 1_000_000_000;

it.effect("lets a file take as long as it does, while something of it gets through", () =>
  Effect.gen(function* () {
    const file = yield* sending(GIGABYTE);
    for (const part of [0.1, 0.2, 0.3, 0.4, 0.5]) {
      yield* TestClock.adjust("50 seconds");
      yield* file.sent(part);
    }
    expect(yield* file.isOver).toBe(false);
    yield* file.sent(1);
    yield* file.answers;
    expect(yield* file.end).toBe("kept");
  }),
);

it.effect("gives up and stops it once nothing got through for a minute, from the start on or later", () =>
  Effect.gen(function* () {
    const silent = yield* sending(10);
    const hanging = yield* sending(10);
    yield* TestClock.adjust("30 seconds");
    yield* hanging.sent(0.4);
    yield* TestClock.adjust("31 seconds");
    expect(yield* silent.end).toBe("The upload stalled for a minute");
    expect(yield* hanging.isOver).toBe(false);
    // To hear the same again is no progress.
    yield* hanging.sent(0.4);
    yield* TestClock.adjust("30 seconds");
    expect(yield* hanging.end).toBe("The upload stalled for a minute");
    expect([silent.isStopped(), hanging.isStopped()]).toEqual([true, true]);
  }),
);

it.effect("waits longer once all was sent, the more the larger it is, and not for good", () =>
  Effect.gen(function* () {
    const large = yield* sending(GIGABYTE);
    const small = yield* sending(10);
    yield* Effect.all([large.sent(1), small.sent(1)]);
    yield* TestClock.adjust("61 seconds");
    expect(yield* small.end).toBe("The server never confirmed the upload");
    yield* TestClock.adjust("15 minutes");
    expect(yield* large.isOver).toBe(false);
    yield* TestClock.adjust("2 minutes");
    expect(yield* large.end).toBe("The server never confirmed the upload");
  }),
);

/** What the place says of each file, in turn; it says nothing where there is none. */
const answers: Array<{ readonly status: number; readonly says: string } | "lost"> = [];
let tries = 0;
/** What comes of each try to send a file in pieces. */
const ends: Array<SentAnswer | "lost" | "hangs"> = [];
let forgotten = 0;
beforeAll(() => {
  runIn(
    placeOf({
      resumable: () =>
        Effect.succeed({
          send: () =>
            Effect.suspend(() => {
              tries += 1;
              const end = ends.shift() ?? "hangs";
              return end === "hangs"
                ? Effect.never
                : end === "lost"
                  ? Effect.fail(new ConnectionLost())
                  : Effect.succeed(end);
            }),
          forget: Effect.sync(() => {
            forgotten += 1;
          }),
        }),
      sendFile: ({ onProgress }) =>
        Effect.suspend(() => {
          tries += 1;
          const answer = answers.shift();
          if (answer === undefined) {
            return Effect.never;
          }
          if (answer === "lost") {
            return Effect.fail(new ConnectionLost());
          }
          onProgress(1);
          return Effect.succeed(answer);
        }),
    }),
  );
});
beforeEach(() => {
  answers.length = 0;
  ends.length = 0;
  forgotten = 0;
  tries = 0;
});
const heard: Array<number> = [];
const sent = upload({
  method: "PUT",
  path: "/api/x",
  body: { size: 5 },
  name: "pears.txt",
  onProgress: (part) => heard.push(part),
}).pipe(Effect.match({ onSuccess: (said) => said, onFailure: ({ message }) => message }));

it.effect.each([
  { status: 200, answer: "kept", says: "kept" },
  { status: 413, answer: "", says: "pears.txt is too large" },
  { status: 409, answer: "There is one already", says: "There is one already" },
  { status: 502, answer: "", says: "Couldn't upload pears.txt" },
])("says what came of any upload: $status $answer", ({ status, answer, says }) =>
  Effect.gen(function* () {
    answers.push({ status, says: answer });
    expect(yield* sent).toBe(says);
  }),
);

it.effect("gives up any upload that hangs", () =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(sent, { startImmediately: true });
    yield* TestClock.adjust("61 seconds");
    expect(yield* Fiber.join(fiber)).toBe("The upload stalled for a minute");
  }),
);

it.effect("sends a file again whose connection was lost, and gives up in the end", () =>
  Effect.gen(function* () {
    const back = Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(sent, { startImmediately: true });
      yield* TestClock.adjust("40 seconds");
      return yield* Fiber.join(fiber);
    });
    heard.length = 0;
    answers.push("lost", "lost", { status: 200, says: "kept" });
    expect(yield* back).toBe("kept");
    expect(tries).toBe(3);
    expect(heard).toEqual([1]);
    answers.push(...Array.from({ length: 40 }, () => "lost" as const));
    expect(yield* back).toBe("Couldn't upload pears.txt");
  }),
);

const inPieces = uploadInPieces("/api/uploads", { name: "pears.txt", size: 5 }, () => undefined).pipe(
  Effect.match({ onSuccess: (id) => id, onFailure: ({ message }) => message }),
);

it.effect("goes on with a file for as long as it takes, also where nothing gets through any more", () =>
  Effect.gen(function* () {
    ends.push(...Array.from({ length: 100 }, () => "lost" as const), "hangs", { _tag: "Kept", id: "1" });
    const fiber = yield* Effect.forkChild(inPieces, { startImmediately: true });
    yield* TestClock.adjust("20 minutes");
    expect(yield* Fiber.join(fiber)).toBe("1");
    expect([tries, forgotten]).toEqual([102, 0]);
  }),
);

it.effect("says why the server does not take a file, and has it forget one that nobody wants any more", () =>
  Effect.gen(function* () {
    ends.push({ _tag: "Refused", status: 413, says: "" }, { _tag: "Refused", status: 503, says: "No room" });
    expect([yield* inPieces, yield* inPieces]).toEqual(["pears.txt is too large", "No room"]);
    const fiber = yield* Effect.forkChild(inPieces, { startImmediately: true });
    expect(forgotten).toBe(0);
    yield* Fiber.interrupt(fiber);
    expect(forgotten).toBe(1);
  }),
);

const begun = (size: number) =>
  Effect.forkChild(
    uploadInPieces("/api/uploads", { name: "a", size }, () => undefined),
    {
      startImmediately: true,
    },
  );

it.effect("sends two large files at a time, and small ones beside them", () =>
  Effect.gen(function* () {
    const large = yield* Effect.forEach([1, 2, 3], () => begun(20 * 1024 * 1024));
    expect(tries).toBe(2);
    const small = yield* begun(5);
    expect(tries).toBe(3);
    ends.push({ _tag: "Kept", id: "3" });
    yield* Effect.forEach(large.slice(0, 1), Fiber.interrupt);
    expect(yield* Effect.forEach(large.slice(2), Fiber.join)).toEqual(["3"]);
    yield* Effect.forEach([...large, small], Fiber.interrupt);
  }),
);
