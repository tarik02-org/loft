import { clockWith } from "@loft/domain/testing/clockWith";
import * as Clock from "effect/Clock";
import { CallId } from "@loft/domain/CallId";
import { TerminalId } from "@loft/domain/Terminal";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { NOTHING_GIVEN } from "../src/credentials/given.ts";
import { EnvironmentTerminals } from "../src/environments/EnvironmentTerminals.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { agentHere, folderHere, localIn, keptHere, TerminalsPlace, inTerminals } from "./support/kits/terminalsHere.ts";
import { linesIn } from "./support/plain.ts";

const commandHere = Effect.fnUntraced(function* (cwd: string) {
  const environment = yield* localIn(cwd);
  const { thread } = yield* agentHere();
  const command = "echo once >> count; echo done";
  return {
    thread,
    environment,
    cwd,
    command,
    operation: command,
    callId: CallId.make("one"),
    isInteractive: false,
    given: NOTHING_GIVEN,
    output: () => undefined,
    resumes: () => true,
  };
});

layer(TerminalsPlace, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("pi-env tags are not idempotency keys", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      yield* Effect.gen(function* () {
        const { environment, command } = yield* commandHere(cwd);
        const remote = yield* EnvironmentTerminals;
        const start = remote.start(environment, {
          tag: TerminalId.make(crypto.randomUUID()),
          cwd,
          command,
          shell: null,
          readsInput: false,
          env: {},
          onOutput: () => undefined,
        });
        const one = yield* start;
        const two = yield* start;
        yield* linesIn(`${cwd}/count`, 2);
        yield* remote.kill(environment, one.keptId);
        yield* remote.kill(environment, two.keptId);
        expect(one.keptId).not.toBe(two.keptId);
      }).pipe(inTerminals);
    }),
  );

  for (const point of ["before send", "missing tag", "present tag"] as const) {
    it.effect(`does not launch again after restart: ${point}`, () =>
      Effect.gen(function* () {
        const cwd = yield* folderHere;
        const fs = yield* FileSystem.FileSystem;
        const { rows, stopAtStart } = yield* keptHere;
        const job = yield* Effect.gen(function* () {
          const options = yield* commandHere(cwd);
          const reached = yield* stopAtStart(point === "before send" ? "before" : "after");
          yield* Effect.forkScoped((yield* Terminals).run(options));
          yield* reached;
          const row = yield* Effect.fromNullishOr(
            [...rows.terminals.values()].find((one) => one.threadId === options.thread.id),
          );
          expect(row.keptId).toBeNull();
          if (point !== "before send") {
            yield* linesIn(`${cwd}/count`, 1);
            const remote = yield* EnvironmentTerminals;
            const id = yield* Effect.fromNullishOr(yield* remote.find(options.environment, row.id));
            if (point === "missing tag") {
              yield* remote.kill(options.environment, id);
            }
          }
          return options;
        }).pipe(inTerminals);
        const recover = Effect.flatMap(Terminals, (service) =>
          Effect.match(service.run(job), { onSuccess: (end) => end.output, onFailure: (error) => error.message }),
        ).pipe(inTerminals);
        const results = yield* Effect.all([recover, recover], { concurrency: "unbounded" });
        const actual = (yield* fs.exists(`${cwd}/count`)) ? yield* fs.readFileString(`${cwd}/count`) : "";
        expect(actual).toBe(point === "before send" ? "" : "once\n");
        for (const result of results) {
          expect(result).toContain(point === "present tag" ? "done" : "may have partially run");
        }
      }),
    );
  }

  it.effect("keeps the original deadline after a restart", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const job = yield* Effect.gen(function* () {
        const options = {
          ...(yield* commandHere(cwd)),
          command: "echo once >> count; exec sleep 15",
          timeoutSeconds: 60,
        };
        yield* Effect.forkScoped((yield* Terminals).run(options));
        yield* linesIn(`${cwd}/count`, 1);
        return options;
      }).pipe(inTerminals);
      const clock = yield* Clock.Clock;
      const later = clockWith(clock, { now: () => clock.currentTimeMillisUnsafe() + 120000 });
      const failed = yield* Effect.flatMap(Terminals, (service) => Effect.flip(service.run(job))).pipe(
        inTerminals,
        Effect.provideService(Clock.Clock, later),
      );
      expect(failed.message).toContain("Killed after 60 seconds");
      expect(yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/count`)).toBe("once\n");
    }),
  );

  it.effect("launches once when two servers begin the same call", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const job = yield* commandHere(cwd).pipe(inTerminals);
      const run = Effect.flatMap(Terminals, (service) => service.run(job)).pipe(inTerminals);
      const [first, second] = yield* Effect.all([run, run], { concurrency: "unbounded" });
      expect(first.output.trim()).toBe("done");
      expect(second).toEqual(first);
      expect(yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/count`)).toBe("once\n");
    }),
  );

  it.effect("reads a finished result but not one for another operation or environment", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      yield* Effect.gen(function* () {
        const job = yield* commandHere(cwd);
        const { run } = yield* Terminals;
        const result = yield* run(job);
        expect(yield* run(job)).toEqual(result);
        expect((yield* Effect.flip(run({ ...job, operation: "another", command: "echo another" }))).message).toContain(
          "different",
        );
        expect((yield* Effect.flip(run({ ...job, environment: yield* localIn(cwd) }))).message).toContain("different");
        expect(
          (yield* Effect.flip(run({ ...job, environment: { ...job.environment, target: { _tag: "Computer" } } })))
            .message,
        ).toContain("different");
        expect(yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/count`)).toBe("once\n");
      }).pipe(inTerminals);
    }),
  );
});
