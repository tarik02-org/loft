import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { Environments } from "@loft/plugin/server/Environments";
import type { ListenedPort } from "@loft/plugin/server/Environments";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** How long what listens is known without another look. */
const KNOWN = Duration.seconds(5);
/** A port that was not there may be by now, but not after so little. */
const SOONEST = Duration.toMillis(Duration.seconds(1));
/** How long an environment may take to say what listens there. */
const PATIENCE = Duration.seconds(8);

interface At {
  readonly environment: Environment;
  readonly projectId: ProjectId;
}

/** Knows what listens in environments, as it was a moment ago. Of one that does not answer nothing is known. */
export const makeListeners = Effect.fn("makeListeners")(function* () {
  const environments = yield* Environments;
  const looks = yield* Cache.make({
    capacity: 200,
    timeToLive: KNOWN,
    lookup: Effect.fnUntraced(function* ({ environment, projectId }: At) {
      const ports = yield* environments.listening(environment, projectId).pipe(
        Effect.timeout(PATIENCE),
        Effect.catchTag(["EnvironmentUnavailable", "TimeoutError"], () =>
          Effect.succeed<ReadonlyArray<ListenedPort>>([]),
        ),
      );
      return { ports, at: yield* Clock.currentTimeMillis };
    }),
  });
  const listen = (at: At) => Cache.get(looks, at);
  const forget = (at: At) => Cache.invalidate(looks, at);

  return {
    /** All that listens there. */
    in: (at: At) => Effect.map(listen(at), ({ ports }) => ports),
    /** Who listens on a port. If nobody does, it is looked again, as it may have begun just now. */
    on: Effect.fnUntraced(function* (at: At, port: number) {
      const isIt = (one: ListenedPort) => one.port === port;
      const { ports, at: when } = yield* listen(at);
      const found = ports.find(isIt);
      if (found !== undefined || (yield* Clock.currentTimeMillis) - when < SOONEST) {
        return found;
      }
      yield* forget(at);
      return (yield* listen(at)).ports.find(isIt);
    }),
    forget,
  };
});
