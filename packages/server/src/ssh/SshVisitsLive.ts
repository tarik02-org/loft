import type { Environment, Visit } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import { entersEnvironment } from "@loft/domain/grants";
import { byId } from "@loft/domain/projectTree";
import type * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { AccessLimits } from "../auth/AccessLimits.ts";
import { AccessLimitsLive } from "../auth/AccessLimitsLive.ts";
import type { Identity } from "../auth/Auth.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { BroughtProgram } from "../environments/BroughtProgram.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { mayBeUsed } from "../environments/mayBeUsed.ts";
import { Machines } from "../machines/Machines.ts";
import { Projects } from "../projects/Projects.ts";
import { SshVisits } from "./SshVisits.ts";

/** Shorter than the shortest time after which a machine goes to sleep. */
const BEAT = Duration.seconds(20);
/** Only a change of the access itself is told. */
const RECHECK = Duration.minutes(1);

const notReached = (name: string) =>
  new Rejected({
    reason: { _tag: "Invalid" },
    detail: `There's no environment ${name} that you can open with this sign-in`,
  });

export const makeSshVisits = Effect.fn("makeSshVisits")(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const accessLimits = yield* AccessLimits;
  const changes = yield* Changes;
  const machines = yield* Machines;
  const programs = yield* EnvironmentPrograms;
  const brought = yield* BroughtProgram;
  const now = new Set<Visit>();
  yield* machines.inUseOnSettle(Effect.sync(() => [...now].map(({ environmentId }) => environmentId)));

  /** Of these, those that it gets into. */
  const entered = Effect.fnUntraced(function* (
    { id }: Extract<Identity, { readonly _tag: "Token" }>,
    all: ReadonlyArray<Environment>,
  ) {
    const [limits] = yield* accessLimits.of([id]);
    if (limits === null) {
      return all;
    }
    const [known, levels] = yield* Effect.all([Effect.map(projects.list, byId), catalog.levels]);
    return all.filter((environment) => entersEnvironment(limits ?? [], environment, known, levels));
  });
  const visited = (visit: Visit) =>
    Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => now.add(visit)),
        changes.tell("visits"),
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => now.delete(visit)),
          changes.tell("visits"),
        ),
    );

  return SshVisits.of({
    names: (who) =>
      Effect.map(
        Effect.flatMap(catalog.environments, (all) => entered(who, all)),
        (all) => all.map(({ name }) => name).toSorted(),
      ),
    list: Effect.sync(() => [...now]),
    visit: Effect.fn("SshVisits.visit")(function* (who, name, line) {
      // Names are in small letters, and somebody types.
      const wanted = name.toLowerCase();
      const found = (yield* catalog.environments).filter((one) => one.name === wanted);
      const [environment] = yield* entered(who, found);
      if (environment === undefined) {
        return yield* notReached(name);
      }
      yield* mayBeUsed(environment);
      yield* Effect.annotateLogsScoped({ environment: environment.name, access: who.name });

      const isAwake = (yield* machines.list).some(
        ({ environmentId, state }) => environmentId === environment.id && state === "hot",
      );
      yield* environment.target._tag === "Made" && !isAwake ? line.say(`Waking ${environment.name}…`) : Effect.void;
      // It is there once this returns, and from then on by what is said each time.
      yield* Effect.scoped(machines.use(environment));
      yield* (
        machines
          .touch(environment)
          // BOUNDARY: A failed keepalive is logged separately from the result of the SSH session.
          .pipe(Effect.repeat(Schedule.spaced(BEAT)), Effect.ignoreCause({ log: "Debug" }), Effect.forkScoped)
      );
      yield* visited({ environmentId: environment.id, access: who.name });

      const program = yield* brought.in(environment, line.say(`Bringing ssh to ${environment.name}…`));
      // It is not held back here. SSH does so itself, from one end to the other.
      const printed = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const said = yield* Queue.unbounded<string, Cause.Done>();
      const decoder = new TextDecoder();
      const server = yield* programs.open(
        environment,
        { argv: [program, "ssh", "serve"] },
        {
          stdout: (bytes) => {
            Queue.offerUnsafe(printed, bytes);
          },
          stderr: (bytes) => {
            Queue.offerUnsafe(said, decoder.decode(bytes, { stream: true }));
          },
        },
        { isTalking: true },
      );
      yield* Effect.logInfo("Somebody is in an environment by ssh");
      const out = Effect.andThen(
        Stream.runForEach(Stream.fromQueue(printed), line.send),
        // All that came of it is told, and nothing comes any more.
        Effect.void,
      );
      const words = Stream.fromQueue(said).pipe(
        Stream.splitLines,
        Stream.runForEach((text) => line.say(text)),
        Effect.andThen(Effect.never),
      );
      const typed = Effect.andThen(Stream.runForEach(line.came, server.write), server.closeInput);
      const ended = Effect.andThen(server.exited, Queue.end(printed));
      /** Until it gets there no more: somebody has given it a lesser level, changed that one, or taken a zone away. */
      const kept = Effect.gen(function* () {
        const { next } = yield* changes.signals;
        const limited = next.pipe(Effect.repeat({ until: ({ kind }) => kind === "limited" }));
        for (;;) {
          yield* Effect.timeoutOption(limited, RECHECK);
          const there = (yield* catalog.environments).filter(({ id }) => id === environment.id);
          if ((yield* entered(who, there)).length === 0) {
            return yield* notReached(name);
          }
        }
      });
      yield* Effect.raceAllFirst([
        // The last bytes are sent before it is over.
        Effect.all([out, ended], { concurrency: 2, discard: true }),
        Effect.andThen(typed, Effect.never),
        words,
        kept,
        machines.slept(environment),
      ]);
      return undefined;
    }),
  });
});

export const SshVisitsLive = Layer.effect(SshVisits, makeSshVisits()).pipe(Layer.provide(AccessLimitsLive));
