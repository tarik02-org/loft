import { isOwnBuild } from "@loft/domain/Update";
import { moveFolder } from "@loft/utils/moveFolder";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";

import type { Answer, Ask } from "../service/control.ts";
import type { Desk } from "./desk.ts";
import type { Signal } from "./launching.ts";
import type { Versions } from "./versions.ts";

const refused = (why: string): Answer => ({ _tag: "Refused", why });
const HEARD: Answer = { _tag: "Heard" };

/** Answers what is asked of the launcher from outside. The folder of versions is written here alone, and by its servers. */
export const makeAnswering = Effect.fn("makeAnswering")(function* ({
  desk: { now, waiting, wanted },
  versions,
  folder,
  signals,
}: {
  readonly desk: Desk;
  readonly versions: Versions;
  /** That of the versions. */
  readonly folder: string;
  readonly signals: Queue.Enqueue<Signal>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const take = Effect.fnUntraced(
    function* (version: string, from: string) {
      const running = yield* Ref.get(now);
      if (running === undefined) {
        return refused("Loft is still starting");
      }
      if (isOwnBuild(running.version.name)) {
        return refused("A build that an agent has made runs. Go back to the published version first");
      }
      waiting.add(version);
      const to = `${folder}/${version}`;
      yield* fs.makeDirectory(folder, { recursive: true });
      if (yield* fs.exists(to)) {
        // Loft has got the same one itself.
        yield* fs.remove(from, { recursive: true });
      } else {
        yield* moveFolder(from, to);
      }
      yield* Queue.offer(wanted, { name: version, onlyIfNewer: true });
      return HEARD;
    },
    Effect.provideService(FileSystem.FileSystem, fs),
  );

  return (ask: Ask): Effect.Effect<Answer> => {
    switch (ask._tag) {
      case "Look":
        return Effect.gen(function* () {
          const running = yield* Ref.get(now);
          if (running === undefined) {
            return refused("Loft is still starting");
          }
          return {
            _tag: "Now",
            version: running.version.name,
            built: Option.getOrNull(yield* versions.builtOf(running.version)),
            isWell: yield* running.isWell,
            isOnTrial: running.isOnTrial,
          };
        });
      case "Take":
        return take(ask.version, ask.from).pipe(
          Effect.catchTag("PlatformError", ({ message }) =>
            Effect.sync(() => {
              waiting.delete(ask.version);
              return refused(message);
            }),
          ),
        );
      case "Stop":
        return Effect.as(Queue.offer(signals, "SIGTERM"), HEARD);
    }
  };
});
