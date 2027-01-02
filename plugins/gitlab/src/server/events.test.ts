import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import type { Host } from "@loft/plugin-coding/contract/Adapters";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import * as JsonText from "@loft/utils/JsonText";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";

import { makeEvents, makeLooks } from "./events.ts";

const Command = Schema.fromJsonString(
  Schema.Struct({ command: Schema.Literals(["subscribe", "unsubscribe"]), identifier: Schema.String }),
);
const decodeCommand = Schema.decodeUnknownSync(Command);

const ACCOUNT = AccountId.make("one");
const refOf = (number: number) => ({ accountId: ACCOUNT, repository: "Acme/App", kind: "pull", number }) as const;
const placeOf = (number: number, stages: ReadonlyArray<string> = []) => ({
  project: "gid://gitlab/Project/7",
  merge: `gid://gitlab/MergeRequest/${number}00`,
  stages,
});

/** GitLab's socket, as far as Loft uses it. It lets in who has this token, and knows nothing of what is refused. */
const makeCable = Effect.gen(function* () {
  const now = { token: "key", status: 101, refuses: "nothing" };
  const opened: Array<{
    readonly origin: string | undefined;
    readonly asked: Set<string>;
    readonly frames: Queue.Queue<string | Socket.CloseEvent>;
  }> = [];
  let handshakes = 0;

  const server = yield* HttpServer.HttpServer;
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      handshakes += 1;
      if (request.url !== "/-/cable" || now.status !== 101) {
        return HttpServerResponse.empty({ status: now.status === 101 ? 404 : now.status });
      }
      const socket = yield* request.upgrade;
      const pull = yield* Socket.readerString(socket);
      const { write } = yield* socket.writer;
      const say = (frame: object) => write(JsonText.of(frame));
      if (request.headers["authorization"] !== `Bearer ${now.token}`) {
        yield* say({ type: "disconnect", reason: "invalid_request", reconnect: false });
        yield* write(new Socket.CloseEvent(1000));
        return HttpServerResponse.empty();
      }
      const asked = new Set<string>();
      const frames = yield* Queue.unbounded<string | Socket.CloseEvent>();
      opened.push({ origin: request.headers["origin"], asked, frames });
      yield* say({ type: "welcome" });
      yield* say({ type: "ping", message: 1 }).pipe(Effect.repeat(Schedule.spaced("3 seconds")), Effect.forkScoped);
      yield* Queue.take(frames).pipe(Effect.flatMap(write), Effect.forever, Effect.forkScoped);
      return yield* pull.pipe(
        Effect.flatMap((texts) =>
          Effect.forEach(texts, (text) => {
            const { command, identifier } = decodeCommand(text);
            if (command === "unsubscribe") {
              asked.delete(identifier);
              return Effect.void;
            }
            asked.add(identifier);
            const errors = [{ message: "Field doesn't exist on type 'Subscription'" }];
            return Effect.andThen(
              identifier.includes(now.refuses)
                ? say({ identifier, message: { result: { errors }, more: true } })
                : Effect.void,
              say({ identifier, type: "confirm_subscription" }),
            );
          }),
        ),
        Effect.forever,
      );
    }).pipe(
      Effect.scoped,
      Effect.catchTag("SocketError", () => Effect.succeed(HttpServerResponse.empty())),
    ),
  );

  const last = Effect.suspend(() => Effect.fromNullishOr(opened.at(-1)));
  return {
    now,
    opened,
    handshakes: () => handshakes,
    address: `http://127.0.0.1:${server.address._tag === "UnixPathAddress" ? 0 : server.address.port}`,
    asked: () => [...(opened.at(-1)?.asked ?? [])],
    /** Tells of the last thing that was asked for with this in it. */
    tell: Effect.fnUntraced(function* (what: string, message: object) {
      const { asked, frames } = yield* last;
      const identifier = yield* Effect.fromNullishOr([...asked].find((one) => one.includes(what)));
      yield* Queue.offer(frames, JsonText.of({ identifier, message }));
    }),
    breakOff: Effect.flatMap(last, ({ frames }) => Queue.offer(frames, new Socket.CloseEvent(1011))),
  };
});

const makeLoft = Effect.gen(function* () {
  const cable = yield* makeCable;
  const { listen, hears, learn } = yield* makeEvents();
  const own = { token: "key" };
  const looks: Array<number> = [];
  const signIn = Effect.sync((): Host => ({ address: cable.address, token: Redacted.make(own.token), username: null }));
  return {
    cable,
    own,
    looks,
    hears: (number: number) => hears(refOf(number)),
    learn: (number: number, stages?: ReadonlyArray<string>) =>
      learn(cable.address, refOf(number), placeOf(number, stages)),
    listen: (number: number) =>
      Effect.forkScoped(
        listen(
          refOf(number),
          signIn,
          Effect.sync(() => looks.push(number)),
          Effect.void,
        ),
      ),
    heard: (number: number) =>
      hears(refOf(number)).pipe(
        passing("1 second"),
        waitUntil(`what GitLab says of ${number}`, (isHeard) => isHeard),
      ),
    looked: (...numbers: ReadonlyArray<number>) =>
      Effect.sync(() => looks.splice(0)).pipe(
        passing("1 second"),
        waitUntil(`a look at ${numbers.join()}`, (all) => numbers.every((one) => all.includes(one))),
      ),
  };
});
const inTest = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest));

it.effect(
  "hears of all that are waited for by one socket, and has only those looked at that something happens to",
  () =>
    Effect.gen(function* () {
      const { cable, learn, listen, heard, looked, looks } = yield* makeLoft;
      yield* learn(1);
      yield* learn(2, ["gid://gitlab/Ci::Stage/5"]);
      yield* listen(1);
      const second = yield* listen(2);
      yield* heard(1);
      yield* heard(2);
      yield* looked(1, 2);
      expect(cable.opened).toMatchObject([{ origin: cable.address }]);
      expect(cable.asked()).toHaveLength(5);

      yield* TestClock.adjust("5 minutes");
      looks.length = 0;
      yield* learn(2, ["gid://gitlab/Ci::Stage/5", "gid://gitlab/Ci::Stage/6"]);
      yield* Effect.sync(cable.asked).pipe(waitUntil("the other stage", (all) => all.length === 6));
      yield* heard(2);
      yield* TestClock.adjust("1 minute");
      expect(looks).toEqual([]);

      yield* cable.tell('"noteable_id":100', { event: "updated" });
      yield* looked(1);
      yield* cable.tell("ciStageUpdated", { result: { data: { ciStageUpdated: { status: "SUCCESS" } } }, more: true });
      yield* cable.tell("ciStageUpdated", { result: { data: { ciStageUpdated: { status: "FAILED" } } }, more: true });
      expect(yield* looked(2)).toEqual([2]);

      yield* Fiber.interrupt(second);
      yield* Effect.sync(cable.asked).pipe(waitUntil("only what is waited for", (all) => all.length === 2));
      expect(cable.handshakes()).toBe(1);
    }).pipe(inTest),
);

/** Looks, each of which finds something new to read where `isNew` is. */
const makeLooking = Effect.fnUntraced(function* (now: { isNew: boolean }) {
  const all: Array<string> = [];
  const looks: Effect.Success<ReturnType<typeof makeLooks>> = yield* makeLooks(
    (key) =>
      Effect.suspend(() => {
        all.push(key);
        return now.isNew ? looks.read(key) : Effect.void;
      }),
    () => 2,
  );
  yield* Effect.forkScoped(looks.run, { startImmediately: true });
  return {
    add: looks.add,
    read: looks.read,
    after: (time: Duration.Input) => Effect.map(TestClock.adjust(time), () => all.splice(0)),
  };
});

it.effect("looks at once at what happens around a push, and never more often in an hour than without events", () =>
  Effect.gen(function* () {
    const now = { isNew: true };
    const { add, after } = yield* makeLooking(now);
    yield* add("one");
    yield* add("one");
    yield* add("two");
    expect(yield* after("2 seconds")).toEqual(["one", "two"]);
    yield* add("one");
    expect(yield* after("2 seconds")).toEqual(["one"]);

    yield* after("1 hour");
    const ofHour: Array<string> = [];
    for (let second = 0; second < 3600; second += 1) {
      yield* add("one");
      ofHour.push(...(yield* after("1 second")));
    }
    expect(ofHour.length).toBeGreaterThan(50);
    expect(ofHour.length).toBeLessThanOrEqual(72);

    yield* after("1 hour");
    now.isNew = false;
    ofHour.length = 0;
    for (let second = 0; second < 3600; second += 1) {
      yield* add("one");
      ofHour.push(...(yield* after("1 second")));
    }
    expect(ofHour.length).toBeLessThanOrEqual(72);
  }),
);

it.effect("has one wait that changes again and again once the saved looks are used up, but no other one", () =>
  Effect.gen(function* () {
    const { add, after } = yield* makeLooking({ isNew: true });
    const again = Effect.gen(function* () {
      yield* add("one");
      return yield* after("5 seconds");
    });
    const first = yield* Effect.replicateEffect(again, 5);
    expect(first.flat()).toEqual(["one", "one", "one"]);
    yield* add("two");
    expect(yield* after("2 seconds")).toEqual(["two"]);
    expect(yield* after("50 seconds")).toEqual(["one"]);
  }),
);

it.effect("is not held up for long by all that one look has found", () =>
  Effect.gen(function* () {
    const { add, read, after } = yield* makeLooking({ isNew: false });
    yield* add("one");
    yield* after("2 seconds");
    for (const key of ["a", "b", "c", "d", "e", "f"]) {
      yield* read(key);
      yield* read(key);
    }
    yield* add("one");
    expect(yield* after("75 seconds")).toEqual(["one"]);
  }),
);

it.effect("counts a look that finds nothing new only as the query that it is", () =>
  Effect.gen(function* () {
    const { add, after } = yield* makeLooking({ isNew: false });
    const again = Effect.gen(function* () {
      yield* add("one");
      return yield* after("3 seconds");
    });
    expect((yield* Effect.replicateEffect(again, 12)).flat()).toHaveLength(12);
  }),
);

it.effect("looks again after a gap, and signs in anew once the account has another token", () =>
  Effect.gen(function* () {
    const { cable, own, learn, listen, heard, hears, looked } = yield* makeLoft;
    yield* learn(1);
    yield* listen(1);
    yield* heard(1);
    yield* looked(1);

    yield* cable.breakOff;
    yield* hears(1).pipe(waitUntil("the end of the socket", (isHeard) => !isHeard));
    yield* heard(1);
    yield* looked(1);

    cable.now.token = "renewed";
    own.token = "renewed";
    yield* Effect.sync(() => cable.opened.length).pipe(
      passing("10 seconds"),
      waitUntil("a socket with the new token", (count) => count === 3),
    );
    yield* heard(1);
  }).pipe(inTest),
);

it.effect("leaves a server alone for an hour that refuses the socket or the token, but not a new token", () =>
  Effect.gen(function* () {
    const refusals = [
      { refusal: { status: 429 }, times: 6 },
      { refusal: { token: "another" }, times: 1 },
    ];
    for (const { refusal, times } of refusals) {
      yield* Effect.gen(function* () {
        const { cable, own, learn, listen, heard, hears } = yield* makeLoft;
        Object.assign(cable.now, refusal);
        yield* learn(1);
        yield* listen(1);
        yield* Effect.sync(cable.handshakes).pipe(
          passing("10 seconds"),
          waitUntil("the last handshake", (count) => count === times),
        );
        yield* TestClock.adjust("50 minutes");
        expect([cable.handshakes(), yield* hears(1)]).toEqual([times, false]);

        Object.assign(cable.now, { status: 101, token: "new" });
        own.token = "new";
        yield* heard(1);
      }).pipe(inTest);
    }
  }),
);

it.effect("waits a minute at least where the handshake is refused, as that may be for too many requests", () =>
  Effect.gen(function* () {
    const { cable, learn, listen } = yield* makeLoft;
    cable.now.status = 429;
    yield* learn(1);
    yield* listen(1);
    yield* Effect.sync(cable.handshakes).pipe(waitUntil("a handshake", (count) => count === 1));
    const again = Effect.sync(cable.handshakes).pipe(
      passing("2 seconds"),
      stays((count) => count === 1),
    );
    // It looks about 25 times.
    expect(yield* again).toBe(1);
  }).pipe(inTest),
);

it.effect("remembers that a server refuses, also once nobody waits for anything there", () =>
  Effect.gen(function* () {
    const { cable, learn, listen } = yield* makeLoft;
    cable.now.token = "another";
    yield* learn(1);
    const first = yield* listen(1);
    yield* Effect.sync(cable.handshakes).pipe(waitUntil("a handshake", (count) => count === 1));
    yield* TestClock.adjust("1 second");
    yield* Fiber.interrupt(first);
    yield* TestClock.adjust("5 minutes");
    yield* listen(1);
    const later = Effect.sync(cable.handshakes).pipe(
      passing("10 seconds"),
      stays((count) => count === 1),
    );
    expect(yield* later).toBe(1);
    yield* Effect.sync(cable.handshakes).pipe(
      passing("5 minutes"),
      waitUntil("another try after the hour", (count) => count >= 2),
    );
  }).pipe(inTest),
);

it.effect("does not say that it hears of one of which the server tells only a part", () =>
  Effect.gen(function* () {
    const { cable, learn, listen, heard, hears } = yield* makeLoft;
    cable.now.refuses = "ciStageUpdated";
    yield* learn(1);
    yield* learn(2, ["gid://gitlab/Ci::Stage/5"]);
    yield* listen(1);
    yield* listen(2);
    yield* heard(1);
    yield* Effect.sync(cable.asked).pipe(waitUntil("all questions", (all) => all.length === 5));
    yield* TestClock.adjust("1 minute");
    expect(yield* hears(2)).toBe(false);

    // Its pipeline is over.
    yield* learn(2);
    yield* heard(2);
  }).pipe(inTest),
);

it.effect("has one looked at that GitLab was not asked about yet, as that says what it is called there", () =>
  Effect.gen(function* () {
    const { cable, learn, listen, heard, hears, looked } = yield* makeLoft;
    yield* listen(1);
    yield* looked(1);
    expect([cable.asked(), yield* hears(1)]).toEqual([[], false]);
    yield* learn(1);
    yield* heard(1);
  }).pipe(inTest),
);
