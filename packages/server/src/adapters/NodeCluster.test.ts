import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { waitFor } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { GiveOver } from "../site/launching.ts";
import { start } from "./NodeCluster.ts";

/** Starts a server that runs this. */
const started = Effect.fnUntraced(function* (script: string) {
  const fs = yield* FileSystem.FileSystem;
  const file = `${yield* fs.makeTempDirectoryScoped()}/server.mjs`;
  yield* fs.writeFileString(file, script);
  const ended = yield* Deferred.make<number>();
  const server = start(
    file,
    {},
    {
      hear: () => {},
      end: (code) => {
        Deferred.doneUnsafe(ended, Effect.succeed(code));
      },
    },
  );
  return { ...server, ended: Deferred.await(ended).pipe(waitFor("the server to end")) };
});

const runsOn = (value: unknown) => Effect.sync(() => Object.defineProperty(process, "platform", { value }));

// What breaks in any of these ends the launcher, and the run of the tests with an error that nobody has caught.
layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("goes on where it tells something to a server that has ended", () =>
    Effect.gen(function* () {
      const gone = yield* started("process.exit(3);");
      expect(yield* gone.ended).toBe(3);
      gone.tell(GiveOver.make({}));
      const next = yield* started("console.log('high tide'); process.exit(0);");
      expect(yield* next.ended).toBe(0);
      expect(yield* next.log).toBe("high tide\n");
    }),
  );

  it.effect("says to a server on Windows that it is to stop, as nobody there gets a signal", () =>
    Effect.gen(function* () {
      const { value: platform } = Object.getOwnPropertyDescriptor(process, "platform") ?? {};
      yield* Effect.acquireRelease(runsOn("win32"), () => runsOn(platform));
      const server = yield* started(`
        process.on("SIGTERM", () => process.exit(1));
        process.on("message", ({ _tag, signal }) => { console.log(_tag, signal); process.exit(0); });
      `);
      server.kill("SIGTERM");
      expect(yield* server.ended).toBe(0);
      expect(yield* server.log).toBe("Stop SIGTERM\n");
    }),
  );

  it.effect("has a server that cannot be started end, and says why", () =>
    Effect.gen(function* () {
      const program = process.execPath;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          process.execPath = "/nowhere/loft";
        }),
        () =>
          Effect.sync(() => {
            process.execPath = program;
          }),
      );
      const server = yield* started("");
      expect(yield* server.ended).toBe(1);
      expect(yield* server.log).toContain("/nowhere/loft ENOENT");
    }),
  );
});
