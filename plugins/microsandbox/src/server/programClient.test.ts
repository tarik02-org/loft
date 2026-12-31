import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { waitUntil } from "@loft/domain/testing/waiting";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Bytes from "effect/Bytes";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import type * as Socket from "effect/socket/Socket";
import { expect } from "vite-plus/test";

import { MachineId, MachineProblem, StreamId, WINDOW } from "../ProgramRpcs.ts";
import { makeProgramClient } from "./programClient.ts";
import { AS_IT_COMES, makeWriting, reading } from "./programStreams.ts";

/** `cargo build --example stand-in` makes it: the protocol as it is in Rust, over machines that are only names. */
const STAND_IN = process.env["LOFT_MICROSANDBOX_STAND_IN"];

/** The program calls an address, and each call is another client. It is closed by the scope that it is taken in. */
const calls = Effect.gen(function* () {
  const sockets = yield* Queue.unbounded<{ socket: Socket.Socket; isOver: Deferred.Deferred<void> }>();
  const url = yield* serveHere(
    Effect.gen(function* () {
      const isOver = yield* Deferred.make<void>();
      const request = yield* HttpServerRequest.HttpServerRequest;
      yield* Queue.offer(sockets, { socket: yield* request.upgrade, isOver });
      yield* Deferred.await(isOver);
      return HttpServerResponse.empty();
    }),
  );
  yield* ChildProcess.make(STAND_IN ?? "", [url], { stderr: "inherit" });
  const next = Effect.gen(function* () {
    const { socket, isOver } = yield* Queue.take(sockets);
    // A server that closes waits for its requests.
    yield* Effect.addFinalizer(() => Deferred.succeed(isOver, undefined));
    return (yield* makeProgramClient(socket)).client;
  });
  return { next };
});
const called = Effect.flatMap(calls, ({ next }) => next);

const asked = { server: "this Loft", challenge: "new" };
const id = MachineId.make("one");
const accessBy = (token: string) => ({ user: "kim", token: Redacted.make(token) });
const newMachine = { id, image: "debian", access: null, cpus: 2, memoryMb: 512, idleSeconds: 60 };

it.live.skipIf(STAND_IN === undefined)("asks a program in Rust", () =>
  Effect.gen(function* () {
    const program = yield* called;
    expect(yield* program.hello(asked)).toMatchObject({
      version: "stand-in",
      problem: null,
      resizes: true,
      updates: true,
    });
    const newer = { file: "loft-microsandbox-linux-x64", sha256: "of it", signature: "by loft" };
    expect(yield* Effect.flip(program.update(newer))).toMatchObject({
      reason: "Refused",
      detail: "loft-microsandbox-linux-x64 of it by loft",
    });
    yield* program.create(newMachine);
    const same = { id, cpus: null, memoryMb: null, diskMb: null, onlyAsks: true, mayRestart: false };
    expect(yield* program.resize({ ...same, diskMb: 65_536 })).toBe("live");
    expect(yield* program.resize({ ...same, memoryMb: 2048 })).toBe("restart");
    expect(yield* program.sleep({ id })).toBe("programs");
    expect(yield* program.list()).toMatchObject({ machines: [{ id, state: "asleep" }] });
    yield* program.destroy({ id });
    expect(yield* program.list()).toMatchObject({ machines: [] });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.skipIf(STAND_IN === undefined)("gets the errors of calls and of streams as they are in the group", () =>
  Effect.gen(function* () {
    const program = yield* called;
    expect(yield* Effect.flip(program.wake({ id }))).toEqual(
      new MachineProblem({ reason: "Missing", detail: "There is no such machine" }),
    );
    const refused = program.create({ ...newMachine, image: "nobody-has-it" });
    expect(yield* Effect.flip(refused)).toEqual(
      new MachineProblem({ reason: "Refused", detail: "There is no such image" }),
    );
    for (const wrong of [null, accessBy("wrong")]) {
      const denied = program.create({ ...newMachine, image: "private", access: wrong });
      expect(yield* Effect.flip(denied)).toMatchObject({ reason: "Denied" });
    }
    yield* program.create({ ...newMachine, image: "private", access: accessBy("right") });
    const run = program.run({ id: MachineId.make("other"), stream: StreamId.make("a"), argv: ["true"] });
    expect(yield* Effect.flip(Stream.runDrain(run))).toMatchObject({ reason: "Missing" });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.skipIf(STAND_IN === undefined)("sends more than fits into the window, and gets it back in its order", () =>
  Effect.gen(function* () {
    const program = yield* called;
    const stream = StreamId.make("a");
    yield* program.create(newMachine);
    const sent = new Uint8Array(3 * WINDOW + 7).map((_, index) => index % 251);
    const { write, end } = yield* makeWriting(program, stream);
    const received = yield* reading(program, stream, program.connect({ id, stream, port: 80 }, AS_IT_COMES)).pipe(
      Stream.tap(({ _tag }) =>
        _tag === "Connected" ? Effect.forkChild(Effect.andThen(write(sent), end)) : Effect.void,
      ),
      Stream.runCollect,
    );
    const bytes = Bytes.concat(received.map((one) => (one._tag === "Bytes" ? one.bytes : new Uint8Array())));
    expect(Equal.equals(bytes, sent)).toBe(true);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.skipIf(STAND_IN === undefined)("is held up by nobody who does not read", () =>
  Effect.gen(function* () {
    const program = yield* called;
    const stream = StreamId.make("a");
    yield* program.create(newMachine);
    const isThere = yield* Deferred.make<void>();
    yield* reading(program, stream, program.connect({ id, stream, port: 80 }, AS_IT_COMES)).pipe(
      Stream.runForEach(() => Effect.andThen(Deferred.succeed(isThere, undefined), Effect.never)),
      Effect.forkChild,
    );
    yield* Deferred.await(isThere);
    const { write } = yield* makeWriting(program, stream);
    let written = 0;
    const piece = new Uint8Array(WINDOW / 8);
    yield* write(piece).pipe(
      Effect.andThen(
        Effect.sync(() => {
          written += piece.length;
        }),
      ),
      Effect.forever,
      Effect.forkChild,
    );
    yield* Effect.sync(() => written).pipe(waitUntil("the window to be full", (all) => all >= 2 * WINDOW));
    expect(yield* program.hello(asked)).toMatchObject({ version: "stand-in" });
    // What is on its way to it, and what is on its way back.
    expect(written).toBe(2 * WINDOW);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.skipIf(STAND_IN === undefined)("ends what runs there once nobody reads from it", () =>
  Effect.gen(function* () {
    const program = yield* called;
    const stream = StreamId.make("a");
    yield* program.create(newMachine);
    const printed = yield* program.run({ id, stream, argv: ["cat", "-"] }).pipe(Stream.take(2), Stream.runCollect);
    expect(printed).toEqual([{ _tag: "Started" }, { _tag: "Stdout", bytes: new TextEncoder().encode("cat -") }]);
    // It hears of it a moment later.
    const gone = Effect.flip(program.send({ stream, bytes: new Uint8Array(1) })).pipe(
      Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 200 }),
    );
    expect(yield* gone).toMatchObject({ reason: "Missing" });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.skipIf(STAND_IN === undefined)("serves the server of Loft that ends beside the next one", () =>
  Effect.gen(function* () {
    const { next } = yield* calls;
    const until = yield* Scope.make();
    const old = yield* Scope.provide(next, until);
    yield* old.welcome();
    yield* old.create(newMachine);
    const stream = StreamId.make("a");
    const heard = yield* Queue.unbounded<string>();
    const reader = yield* old.connect({ id, stream, port: 80 }).pipe(
      Stream.runForEach((one) =>
        Queue.offer(heard, one._tag === "Bytes" ? new TextDecoder().decode(one.bytes) : one._tag),
      ),
      Effect.forkChild,
    );
    expect(yield* Queue.take(heard)).toBe("Connected");

    yield* old.another();
    const young = yield* next;
    yield* young.welcome();
    expect(yield* young.list()).toEqual(yield* old.list());
    // What the one reads and writes is nothing to the other, also under the same name.
    const bytes = new TextEncoder().encode("still here");
    expect(yield* Effect.flip(young.send({ stream, bytes }))).toMatchObject({ reason: "Missing" });
    yield* old.send({ stream, bytes });
    expect(yield* Queue.take(heard)).toBe("still here");
    // Both ask for the same.
    expect(yield* Effect.all([old.sleep({ id }), young.sleep({ id })], { concurrency: 2 })).toEqual([
      "programs",
      "programs",
    ]);
    expect(yield* old.list()).toMatchObject({ machines: [{ id, state: "asleep" }] });

    yield* Scope.close(until, Exit.void);
    yield* Fiber.await(reader);
    yield* young.wake({ id });
    expect(yield* young.list()).toMatchObject({ machines: [{ id, state: "awake" }] });
  }).pipe(Effect.provide(NodeServices.layer)),
);
