import { clockWith } from "@loft/domain/testing/clockWith";
import * as Clock from "effect/Clock";
import { CallId } from "@loft/domain/CallId";
import { TemplateId } from "@loft/domain/Template";
import { TerminalId } from "@loft/domain/Terminal";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import * as FileSystem from "effect/FileSystem";

import { NOTHING_GIVEN } from "../src/credentials/given.ts";
import { EnvironmentTerminals } from "../src/environments/EnvironmentTerminals.ts";
import { TerminalStore } from "../src/terminals/TerminalStore.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { agentHere, folderHere, localIn, keptHere, TerminalsPlace, inTerminals } from "./support/kits/terminalsHere.ts";
import { linesIn, make, programEnd, untilMade } from "./support/plain.ts";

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
          const { reached } = yield* stopAtStart(point === "before send" ? "before" : "after");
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

  it.effect("waits for a launch that is still in flight at follower takeover", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const { rows, stopAtStart } = yield* keptHere;
      yield* Effect.gen(function* () {
        const job = yield* commandHere(cwd);
        const { reached, resume } = yield* stopAtStart("before");
        const first = yield* Effect.forkScoped((yield* Terminals).run(job));
        yield* reached;
        const row = yield* Effect.fromNullishOr(yield* (yield* TerminalStore).ofCall(job.thread.id, job.callId));
        const follower = yield* Effect.fromNullishOr(rows.followers.get(row.id));
        rows.followers.delete(row.id);
        const second = yield* Effect.forkScoped(Effect.flatMap(Terminals, (t) => t.run(job)).pipe(inTerminals));
        yield* Effect.sync(
          () =>
            (rows.followers.get(row.id)?.server !== follower.server && rows.followers.has(row.id)) ||
            rows.terminals.get(row.id)?.state !== "running",
        ).pipe(waitUntil("the second follower takes over", Boolean));
        expect(rows.terminals.get(row.id)?.state).toBe("running");
        yield* resume;
        expect((yield* Fiber.join(second)).output.trim()).toBe("done");
        expect((yield* Fiber.join(first)).output.trim()).toBe("done");
        expect(yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/count`)).toBe("once\n");
      }).pipe(inTerminals);
    }),
  );

  it.effect("attaches by tag before the previous follower gets its acknowledgement", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const { rows, stopAtStart } = yield* keptHere;
      yield* Effect.gen(function* () {
        const job = yield* commandHere(cwd);
        const { reached, resume } = yield* stopAtStart("after");
        const first = yield* Effect.forkScoped((yield* Terminals).run(job));
        yield* reached;
        const row = yield* Effect.fromNullishOr(yield* (yield* TerminalStore).ofCall(job.thread.id, job.callId));
        rows.followers.delete(row.id);
        const result = yield* Effect.flatMap(Terminals, (t) => t.run(job)).pipe(inTerminals);
        expect(result.output.trim()).toBe("done");
        yield* resume;
        expect(yield* Fiber.join(first)).toEqual(result);
        expect(rows.terminals.get(row.id)?.state).toBe("exited");
        expect(yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/count`)).toBe("once\n");
      }).pipe(inTerminals);
    }),
  );

  it.effect("closes a remote that appears after stop without changing an uncertain outcome", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const { rows, stopAtStart } = yield* keptHere;
      yield* Effect.gen(function* () {
        const job = { ...(yield* commandHere(cwd)), command: "echo $$ > pid; exec sleep 30" };
        const service = yield* Terminals;
        const before = yield* stopAtStart("before");
        const first = yield* Effect.forkScoped(Effect.flip(service.run(job)));
        yield* before.reached;
        const row = yield* Effect.fromNullishOr(yield* (yield* TerminalStore).ofCall(job.thread.id, job.callId));
        yield* Effect.flatMap(Terminals, (other) => other.close(row.id)).pipe(inTerminals);
        expect(rows.terminals.get(row.id)?.state).toBe("lost");
        expect((yield* Fiber.join(first)).message).toContain("may have partially run");
        const after = yield* stopAtStart("after");
        yield* before.resume;
        yield* after.reached;
        yield* linesIn(`${cwd}/pid`, 1);
        yield* after.resume;
        expect(yield* programEnd(`${cwd}/pid`)).toBe(true);
        expect(rows.terminals.get(row.id)).toMatchObject({ state: "lost", keptId: null });
      }).pipe(inTerminals);
    }),
  );

  for (const isLost of [true, false]) {
    it.effect(
      `does not claim to have killed a program whose acknowledgement was lost, and ${isLost ? "its tag" : "which ended by itself"}`,
      () =>
        Effect.gen(function* () {
          const cwd = yield* folderHere;
          const { rows, stopAtStart } = yield* keptHere;
          const job = yield* Effect.gen(function* () {
            const here = { ...(yield* commandHere(cwd)), timeoutSeconds: 60 };
            const options = isLost ? here : { ...here, command: "echo once >> count; exit 3" };
            const { reached } = yield* stopAtStart("after");
            yield* Effect.forkScoped((yield* Terminals).run(options));
            yield* reached;
            yield* linesIn(`${cwd}/count`, 1);
            const remote = yield* EnvironmentTerminals;
            const row = yield* Effect.fromNullishOr(
              yield* (yield* TerminalStore).ofCall(options.thread.id, options.callId),
            );
            const id = yield* Effect.fromNullishOr(yield* remote.find(options.environment, row.id));
            yield* isLost
              ? remote.kill(options.environment, id)
              : remote.running(options.environment).pipe(waitUntil("the end of the program", (all) => !all.has(id)));
            return { ...options, id: row.id };
          }).pipe(inTerminals);
          const clock = yield* Clock.Clock;
          rows.followers.set(job.id, { server: "gone", until: clock.currentTimeMillisUnsafe() + 125000 });
          const later = clockWith(clock, { now: () => clock.currentTimeMillisUnsafe() + 120000 });
          const failed = yield* Effect.flatMap(Terminals, (service) => Effect.flip(service.run(job))).pipe(
            inTerminals,
            Effect.provideService(Clock.Clock, later),
          );
          expect(failed.message).toContain("may have run");
          expect(rows.terminals.get(job.id)?.state).toBe("lost");
          rows.followers.delete(job.id);
        }),
    );
  }

  for (const isNamed of [true, false]) {
    it.effect(`keeps the original deadline after a restart ${isNamed ? "after" : "before"} its name is stored`, () =>
      Effect.gen(function* () {
        const cwd = yield* folderHere;
        const { rows, stopAtStart } = yield* keptHere;
        const job = yield* Effect.gen(function* () {
          const options = {
            ...(yield* commandHere(cwd)),
            command: "echo once >> count; echo $$ > pid; exec sleep 300",
            timeoutSeconds: 60,
          };
          const { reached, resume } = yield* stopAtStart("after");
          yield* Effect.forkScoped((yield* Terminals).run(options));
          yield* reached;
          yield* linesIn(`${cwd}/pid`, 1);
          if (isNamed) {
            yield* resume;
            yield* Effect.sync(() =>
              [...rows.terminals.values()].some((one) => one.threadId === options.thread.id && one.keptId !== null),
            ).pipe(waitUntil("the name of the command", Boolean));
          }
          return options;
        }).pipe(inTerminals);
        const clock = yield* Clock.Clock;
        const later = clockWith(clock, { now: () => clock.currentTimeMillisUnsafe() + 120000 });
        const failed = yield* Effect.flatMap(Terminals, (service) => Effect.flip(service.run(job))).pipe(
          inTerminals,
          Effect.provideService(Clock.Clock, later),
        );
        expect(failed.message).toContain("Killed after 60 seconds");
        expect(yield* programEnd(`${cwd}/pid`)).toBe(true);
        expect(yield* (yield* FileSystem.FileSystem).readFileString(`${cwd}/count`)).toBe("once\n");
      }),
    );
  }

  it.effect("tells how a command ended that the server saw to before its call went on, as its time was over", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const { rows } = yield* keptHere;
      const [running, ending, finished] = yield* Effect.gen(function* () {
        const start = Effect.fnUntraced(function* (command: string) {
          const job = { ...(yield* commandHere(cwd)), command, timeoutSeconds: 60 };
          yield* Effect.forkScoped((yield* Terminals).run(job));
          const row = yield* Effect.sync(() =>
            [...rows.terminals.values()].find((one) => one.threadId === job.thread.id && one.keptId !== null),
          ).pipe(waitForSome("the name of the command"));
          return { job, id: row.id, keptId: row.keptId };
        });
        const all = [
          yield* start("exec sleep 300"),
          yield* start(`echo $$ > ending; ${untilMade("end")}; exit 4`),
          yield* start(`${untilMade("go")}; exit 3`),
        ] as const;
        yield* linesIn(`${cwd}/ending`, 1);
        return all;
      }).pipe(inTerminals);
      const clock = yield* Clock.Clock;
      const later = clockWith(clock, { now: () => clock.currentTimeMillisUnsafe() + 120000 });
      // Nobody takes it up before it has ended by itself.
      for (const { id } of [ending, finished]) {
        rows.followers.set(id, { server: "gone", until: clock.currentTimeMillisUnsafe() + 300000 });
      }
      yield* make(`${cwd}/go`);
      yield* Effect.gen(function* () {
        const { run } = yield* Terminals;
        const remote = yield* EnvironmentTerminals;
        yield* remote
          .running(finished.job.environment)
          .pipe(waitUntil("the end of the program", (all) => finished.keptId !== null && !all.has(finished.keptId)));
        rows.followers.delete(finished.id);
        // Its terminal stays for a while after the program has ended.
        yield* make(`${cwd}/end`);
        yield* programEnd(`${cwd}/ending`);
        rows.followers.delete(ending.id);
        yield* Effect.sync(() => [running, ending, finished].map(({ id }) => rows.terminals.get(id)?.state)).pipe(
          waitUntil("the end of all", (states) => states.every((state) => state === "exited")),
        );
        expect((yield* Effect.flip(run(running.job))).message).toBe("Killed after 60 seconds");
        expect(yield* run(ending.job)).toMatchObject({ exitCode: 4 });
        expect(yield* run(finished.job)).toMatchObject({ exitCode: 3 });
      }).pipe(inTerminals, Effect.provideService(Clock.Clock, later));
    }),
  );

  it.effect("does not launch what was stopped while its environment was still being reached", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const { rows, stopAtFind } = yield* keptHere;
      yield* Effect.gen(function* () {
        const job = yield* commandHere(cwd);
        const service = yield* Terminals;
        const first = yield* stopAtFind;
        const running = yield* Effect.forkScoped(Effect.flip(service.run(job)));
        yield* first.reached;
        const row = yield* Effect.fromNullishOr(yield* (yield* TerminalStore).ofCall(job.thread.id, job.callId));
        const second = yield* stopAtFind;
        const closing = yield* Effect.forkScoped(service.close(row.id));
        yield* second.reached;
        yield* first.resume;
        expect((yield* Fiber.join(running)).message).toContain("may have partially run");
        yield* second.resume;
        yield* Fiber.join(closing);
        expect(rows.terminals.get(row.id)).toMatchObject({ state: "lost", keptId: null });
        expect(yield* (yield* FileSystem.FileSystem).exists(`${cwd}/count`)).toBe(false);
      }).pipe(inTerminals);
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
        const { rows } = yield* keptHere;
        const saved = yield* Effect.fromNullishOr(
          [...rows.terminals.values()].find((one) => one.threadId === job.thread.id),
        );
        const operation = yield* Effect.fromNullishOr(saved.operation);
        const target = { _tag: "Made", templateId: TemplateId.make("one") } as const;
        rows.terminals.set(saved.id, { ...saved, operation: { ...operation, target } });
        expect(
          yield* run({ ...job, environment: { ...job.environment, target: { ...target, isNamed: true } } }),
        ).toEqual(result);
        rows.terminals.set(saved.id, saved);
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
