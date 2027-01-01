import type { LocalServerState } from "@loft/domain/LocalServer";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Option from "effect/Option";

import { failuresAt } from "../site/launching.ts";
import { askLauncher } from "./control.ts";
import type { Now } from "./control.ts";
import type { Place } from "./place.ts";
import { isFree } from "./ports.ts";
import type { ServiceConfig } from "./ServiceConfig.ts";
import { ServiceProblem } from "./ServiceProblem.ts";

const LOOKS = Duration.millis(200);
/** A little longer than the launcher itself gives a server. */
const STARTS_WITHIN = Duration.minutes(2.5);
/** Agents may finish a step first, and then the other one starts. */
const UPDATES_WITHIN = Duration.minutes(5);
/** As long as Loft takes at most to end. */
const ENDS_WITHIN = Duration.seconds(95);

export const taken = (port: number) =>
  new ServiceProblem({
    words: `Another program uses port ${port}, which Loft needs. Close that program and try again`,
    command: "loft service install --port <another port>",
  });

/** The people's address of it. A passkey is only for a name. */
export const addressOf = ({ port }: ServiceConfig) => `http://localhost:${port}`;

/** The last lines that say what is wrong. */
const lastWords = (log: string) => log.trimEnd().split("\n").slice(-12).join("\n");

/** Looks until something is found, or nothing after so long. */
export const until = <A>(found: Effect.Effect<A | undefined, ServiceProblem>, within: Duration.Duration) =>
  found.pipe(
    Effect.repeat({ schedule: Schedule.spaced(LOOKS), until: (one) => one !== undefined }),
    Effect.timeoutOption(within),
    Effect.map(Option.getOrUndefined),
  );

export const watchLauncher = (
  place: Place,
  fs: FileSystem.FileSystem,
  config: Effect.Effect<ServiceConfig | undefined, ServiceProblem>,
) => {
  const look = askLauncher(place.control, { _tag: "Look" }).pipe(
    Effect.option,
    Effect.map((answer): Now | "starting" | undefined =>
      Option.isNone(answer) ? undefined : answer.value._tag === "Now" ? answer.value : "starting",
    ),
  );
  const { failed } = failuresAt(fs, place.failed);
  const ended = until(
    Effect.map(look, (now) => (now === undefined ? true : undefined)),
    ENDS_WITHIN,
  );

  const whyNot = Effect.fnUntraced(function* (port: number, said: number) {
    if (!(yield* isFree(port)) && (yield* look) === undefined) {
      return yield* taken(port);
    }
    const log = yield* Effect.orElseSucceed(fs.readFileString(place.log), () => "");
    const words = lastWords(log.length >= said ? log.slice(said) : log);
    return yield* new ServiceProblem({
      words: ["Loft doesn't start on this computer", ...(words === "" ? [] : [words])].join("\n"),
    });
  });
  const sizeOfLog = Effect.orElseSucceed(
    Effect.map(fs.readFileString(place.log), ({ length }) => length),
    () => 0,
  );

  /** Waits until it is well. One that has ended by itself is started again by the system, and does not get well by that. */
  const untilWell = Effect.fnUntraced(function* (port: number, said: number) {
    let wasThere = false;
    const well = yield* until(
      Effect.gen(function* () {
        const now = yield* look;
        if (now === undefined) {
          return wasThere ? yield* whyNot(port, said) : undefined;
        }
        wasThere = true;
        return now !== "starting" && now.isWell ? now : undefined;
      }),
      STARTS_WITHIN,
    );
    return well ?? (yield* whyNot(port, said));
  });

  const stateNow = Effect.gen(function* () {
    const kept = yield* config;
    const none = {
      type: "state",
      version: null,
      address: null,
      log: place.log,
      data: place.data,
      problem: null,
    } as const;
    if (kept === undefined) {
      return { ...none, state: "none" } satisfies LocalServerState;
    }
    const known = { ...none, address: addressOf(kept) };
    const now = yield* look;
    if (now !== undefined && now !== "starting") {
      const last = yield* failed;
      return {
        ...known,
        state: now.isWell ? "running" : "starting",
        version: now.version,
        problem:
          last === undefined || last.version === now.version
            ? null
            : `Loft ${last.version} didn't start, so ${now.version} continues. ${last.why}`,
      } satisfies LocalServerState;
    }
    if (now === "starting") {
      return { ...known, state: "starting" } satisfies LocalServerState;
    }
    if (kept.isStopped) {
      return { ...known, state: "stopped" } satisfies LocalServerState;
    }
    const why = yield* Effect.flip(whyNot(kept.port, 0));
    return { ...known, state: "failing", problem: why.words } satisfies LocalServerState;
  });

  const untilUpdated = (version: string) =>
    until(
      Effect.gen(function* () {
        const now = yield* look;
        const isThere = now !== undefined && now !== "starting" && now.isWell && now.version === version;
        return isThere || (yield* failed)?.version === version ? true : undefined;
      }),
      UPDATES_WITHIN,
    );

  return { look, failed, ended, untilWell, untilUpdated, sizeOfLog, stateNow };
};
