import { ask } from "@loft/database/Store";
import type { Computer } from "@loft/domain/Computer";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { isNewer } from "../site/isNewer.ts";
import { plainProblem } from "./computerHearing.ts";
import { ComputerStore } from "./ComputerStore.ts";
import type { ComputerRecord } from "./ComputerStore.ts";
import type { Link } from "./openComputers.ts";
import { ProgramFiles } from "./ProgramFiles.ts";

/** So long a computer that is away may take to come back and still get what somebody has asked for. */
const LASTS = Duration.days(1);

/**
 * Newer versions of Loft Link for computers that have an older one. Loft can only offer one: the program there takes none
 * that is not signed with a key of Loft.
 */
export const makeComputerUpdates = Effect.fn("makeComputerUpdates")(function* (tell: Effect.Effect<void>) {
  const store = yield* ComputerStore;
  const own = yield* Effect.scope;
  const files = yield* ProgramFiles;

  /** What there is for one, and what has become of it; nothing if it has the newest that this Loft gives out. */
  const updateOf = Effect.fnUntraced(function* (computer: ComputerRecord): Effect.fn.Return<Computer["update"]> {
    const version = yield* files.version("loft");
    if (version === undefined || computer.version === null || !isNewer(version, computer.version)) {
      return null;
    }
    const now = yield* Clock.currentTimeMillis;
    return {
      version,
      by:
        computer.updates === null
          ? "Connecting"
          : computer.updates && (yield* files.signed("loft", computer)) !== undefined
            ? "Loft"
            : "Command",
      isAsked: computer.updateAskedAt !== null && now - computer.updateAskedAt < Duration.toMillis(LASTS),
      problem: computer.updateProblem,
    };
  });

  return {
    of: updateOf,
    /** Has one that is there get what somebody has asked for, unless it was told already. */
    offer: Effect.fnUntraced(function* (id: EnvironmentId, link: Link) {
      const computer = yield* ask(store.get(id));
      const update = computer === undefined ? null : yield* updateOf(computer);
      if (computer === undefined || update?.by !== "Loft" || !update.isAsked) {
        return;
      }
      const program = yield* files.signed("loft", computer);
      if (program !== undefined && link.offeredAt !== computer.updateAskedAt) {
        link.offeredAt = computer.updateAskedAt;
        // The computer asks for the file only once, so it has to be here. Others don't wait until it is.
        yield* program.bytes.pipe(
          Effect.andThen(
            Effect.sync(() => {
              link.newer = program;
              link.say({ type: "update", sha256: program.sha256, signature: program.signature });
            }),
          ),
          Effect.catchTag("SetupFailed", ({ detail }) =>
            Effect.andThen(ask(store.notUpdated(computer.key, plainProblem(detail))), tell),
          ),
          Effect.forkIn(own),
        );
      }
    }),
  };
});
export type ComputerUpdates = Effect.Success<ReturnType<typeof makeComputerUpdates>>;
