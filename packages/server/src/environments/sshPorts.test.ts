import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import { expect, layer } from "@effect/vitest";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { unavailable } from "./failures.ts";
import { makeSshPorts } from "./sshPorts.ts";

const target = { _tag: "Ssh", host: "harbour.example" } as const;
const machine = { id: EnvironmentId.make("harbour"), name: "harbour", target, zones: NO_ZONE };

const bytesOf = (text: string) => new TextEncoder().encode(text);

/** A program that says this, and nothing else. */
const programOf = (stderr: Stream.Stream<Uint8Array>) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.never,
    exitStatus: Effect.never,
    isRunning: Effect.succeed(true),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: Stream.empty,
    stderr,
    all: stderr,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });

/** A machine whose ssh refuses a port. Why, the connection that is held says only once `says` is called. */
const refusing = Effect.gen(function* () {
  const why = yield* Deferred.make<string>();
  const held = Stream.make(bytesOf("debug1: Entering interactive session.\r\n")).pipe(
    Stream.concat(
      Stream.fromEffect(Effect.map(Deferred.await(why), (text) => bytesOf(`channel 2: open failed: ${text}\r\n`))),
    ),
    Stream.concat(Stream.never),
  );
  const isAsked = yield* Deferred.make<void>();
  const spawner = ChildProcessSpawner.make((command) =>
    "args" in command && command.args.includes("-N")
      ? Effect.succeed(programOf(held))
      : Effect.as(
          Deferred.succeed(isAsked, undefined),
          programOf(Stream.make(bytesOf("mux_client_request_stdio_fwd: Session open refused by peer\r\n"))),
        ),
  );
  const { ofServer } = yield* makeSshPorts().pipe(
    Effect.provide([
      Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Layer.mock(TurnedOff, { changes: Stream.never }),
      Layer.mock(EnvironmentConnections, {
        sshTarget: () =>
          Effect.succeed({ host: "harbour.example", knownHostsFile: "/dev/null", hostKeyAlias: "harbour" }),
      }),
    ]),
  );
  const asked = yield* Effect.forkChild(Effect.flip(Effect.scoped(ofServer(machine, 44_761))), {
    startImmediately: true,
  });
  yield* Deferred.await(isAsked);
  return {
    says: (text: string) => Deferred.succeed(why, text),
    /** What whoever asked for the port is told. */
    told: Fiber.join(asked),
    /** Whether they are told something within so much time. */
    isToldIn: (time: `${number} second` | `${number} seconds`) =>
      Effect.map(TestClock.adjust(time), () => asked.pollUnsafe() !== undefined),
  };
});

layer(NodeServices.layer)((it) => {
  it.effect("gives nobody a connection of a machine that was turned off, though it takes a moment to end", () =>
    Effect.gen(function* () {
      const off = yield* Deferred.make<void>();
      const isKilled = yield* Deferred.make<void>();
      const spawner = ChildProcessSpawner.make((command) => {
        const isHeld = "args" in command && command.args.includes("-N");
        const says = isHeld ? "debug1: Entering interactive session.\r\n" : "debug1: master session id: 2\r\n";
        const program = programOf(Stream.concat(Stream.make(bytesOf(says)), Stream.never));
        // It was told to end, and has not yet.
        return Effect.succeed({ ...program, kill: () => Effect.asVoid(Deferred.succeed(isKilled, undefined)) });
      });
      const { ofServer } = yield* makeSshPorts().pipe(
        Effect.provide([
          Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Layer.mock(TurnedOff, {
            changes: Stream.fromEffect(Deferred.await(off)),
            has: () => Effect.succeed(true),
          }),
          Layer.mock(EnvironmentConnections, {
            sshTarget: (environment) =>
              Effect.flatMap(Deferred.isDone(off), (isOff) =>
                isOff
                  ? Effect.fail(unavailable(environment, "TurnedOff", "it is turned off in Settings"))
                  : Effect.succeed({ host: "harbour.example", knownHostsFile: "/dev/null", hostKeyAlias: "harbour" }),
              ),
          }),
        ]),
      );
      yield* Effect.scoped(ofServer(machine, 44_761));
      yield* Deferred.succeed(off, undefined);
      yield* Deferred.await(isKilled);
      expect(yield* Effect.flip(Effect.scoped(ofServer(machine, 44_761)))).toMatchObject({
        reason: { _tag: "TurnedOff" },
      });
    }),
  );

  it.effect("waits a little for ssh to say why a port was refused, which another program of it does", () =>
    Effect.gen(function* () {
      const { says, told, isToldIn } = yield* refusing;
      expect(yield* isToldIn("1 second")).toBe(false);
      yield* says("administratively prohibited: open failed");
      expect(yield* told).toMatchObject({
        _tag: "EnvironmentUnavailable",
        detail: "its SSH server lets nobody reach ports (AllowTcpForwarding)",
      });
    }),
  );

  it.effect("says that nothing listens there, also if ssh never says why", () =>
    Effect.gen(function* () {
      const closed = { _tag: "PortClosed", port: 44_761 };
      const one = yield* refusing;
      yield* one.says("connect failed: Connection refused");
      expect(yield* one.told).toMatchObject(closed);
      const other = yield* refusing;
      yield* Effect.repeat(other.isToldIn("3 seconds"), { until: (is) => is });
      expect(yield* other.told).toMatchObject(closed);
    }),
  );
});
