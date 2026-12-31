// @module-tag database
import * as Duration from "effect/Duration";
import { waitForSome } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import { expect, layer } from "@effect/vitest";

import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { environment, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells when the connection to an environment was lost and made again", () =>
    Effect.gen(function* () {
      const said: Array<unknown> = [];
      const logger = Logger.make(({ message }) => {
        said.push(...[message].flat());
      });
      const reconnects = Effect.map(
        Metric.snapshot,
        (metrics) => metrics.find(({ id }) => id === "loft.environment.reconnects")?.state,
      );
      const state = yield* Effect.gen(function* () {
        const programs = yield* EnvironmentPrograms;
        const at = yield* environment((yield* zone).id);
        const daemon = programs.print(at, ["sh", "-c", "ps -o pid=,comm= -p $(ps -o ppid= -p $PPID)"], {
          cwd: at.cwd,
          timeout: Duration.seconds(5),
          maxSize: 1000,
        });
        const [, pid = "", command = ""] = /^\s*(\d+)\s+(.*)$/.exec((yield* daemon).text.trim()) ?? [];
        // The program at the other end of the connection, and no other.
        expect(command).toContain("pi-env");
        yield* Effect.sync(() => process.kill(Number(pid), "SIGKILL"));
        // Until the end of the connection is noticed, it is still used.
        const again = yield* Effect.option(daemon).pipe(
          Effect.map(Option.getOrUndefined),
          waitForSome("another connection"),
        );
        expect(again.exitCode).toBe(0);
        return yield* reconnects;
      }).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])));
      expect(said).toEqual(["An environment is connected", "An environment is connected again"]);
      expect(state).toMatchObject({ count: 1 });
    }),
  );
});
