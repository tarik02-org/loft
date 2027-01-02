import { asked, orDieAway } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import type { FileStat } from "@loft/plugin/server/ProjectFiles";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import type { Craft, Sight } from "../Craft.ts";
import { NoPage } from "../CraftRpcs.ts";
import { assemble } from "./assembling.ts";
import type { Assembled } from "./assembling.ts";
import { CraftStore } from "./CraftStore.ts";

/** How often a file is looked at that somebody sees. */
const LOOKED_AT = Schedule.spaced("2 seconds");

/** What somebody sees, and what it was made of. */
interface Seen {
  readonly last: number | undefined;
  /** Every file that was looked for, there or not, as it was then. */
  readonly stats: ReadonlyMap<string, FileStat | undefined>;
  /** Why they could not be asked for, if so. */
  readonly away: string | undefined;
}

/** A file in the folder of another one, by its path from there. */
const besideOf = ({ place, path }: FileAddress) => {
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  return (name: string): FileAddress => ({ place, path: `${folder}${name}` });
};

const isSame = (one: FileStat | undefined, other: FileStat | undefined) =>
  one?.size === other?.size && one?.modifiedAt === other?.modifiedAt;

export class Crafts extends Context.Service<
  Crafts,
  {
    /** The page that is in a file, whole. */
    readonly now: (id: ProjectId, file: FileAddress) => Effect.Effect<Assembled, NoPage>;
    /** Keeps what an agent has shown, and answers with the number of its version. */
    readonly keep: (id: ProjectId, file: FileAddress, title: string, page: string) => Effect.Effect<number>;
    readonly version: (id: ProjectId, file: FileAddress, number: number) => Effect.Effect<string, NoPage>;
    readonly list: (id: ProjectId) => Effect.Effect<ReadonlyArray<Craft>>;
    /**
     * What there is to see, and again as it changes. It wakes no environment: while the file cannot be read, its last
     * version is there.
     */
    readonly follow: (id: ProjectId, file: FileAddress) => Stream.Stream<Sight>;
  }
>()("@loft/plugin-crafts/server/Crafts") {}

export const makeCrafts = Effect.fn("makeCrafts")(function* () {
  const files = yield* ProjectFiles;
  const store = yield* CraftStore;

  /** Reads a page, and notes in `stats` what it looked for. */
  const read = (id: ProjectId, file: FileAddress, stats: Map<string, FileStat | undefined>) => {
    const there = besideOf(file);
    return assemble(PosixPath.name(file.path), {
      stat: (name) =>
        Effect.tap(files.stat(id, there(name)), (found) => Effect.sync(() => void stats.set(name, found))),
      read: (name, most) => files.read(id, there(name), most),
    });
  };
  const isAsBefore = (id: ProjectId, file: FileAddress, { stats, away }: Seen) => {
    const there = besideOf(file);
    return Effect.forEach(
      stats,
      ([name, before]) => Effect.map(files.stat(id, there(name)), (now) => isSame(before, now)),
      { concurrency: "unbounded" },
    ).pipe(
      Effect.match({
        onSuccess: (all) => away === undefined && all.every(Boolean),
        onFailure: ({ message }) => message === away,
      }),
    );
  };

  /** What there is to see of a file, if it is another thing than before. */
  const look = Effect.fnUntraced(function* (id: ProjectId, file: FileAddress, before: Seen | undefined) {
    const last = yield* asked(store.last(id, file));
    if (before !== undefined && before.last === last && (yield* isAsBefore(id, file, before))) {
      return undefined;
    }
    const stats = new Map<string, FileStat | undefined>();
    const made = yield* Effect.result(read(id, file, stats));
    const kept = yield* asked(store.page(id, file));
    if (Result.isSuccess(made)) {
      const { page } = made.success;
      const sight: Sight = { page, version: kept?.page === page ? kept.number : null, problem: null };
      return { sight, seen: { last, stats, away: undefined } };
    }
    const { _tag, message } = made.failure;
    const isAway = _tag === "EnvironmentUnavailable" || _tag === "FileUnreadable";
    const sight: Sight = { page: kept?.page ?? null, version: kept?.number ?? null, problem: message };
    return { sight, seen: { last, stats, away: isAway ? message : undefined } };
  });

  const nowInCrafts = Effect.fn("Crafts.now")((id: ProjectId, file: FileAddress) =>
    Effect.catchTag(
      read(id, file, new Map()),
      ["NoSuchPage", "TooLarge", "EnvironmentUnavailable", "FileUnreadable"],
      ({ message }) => new NoPage({ message }),
    ),
  );

  const keep = Effect.fn("Crafts.keep")((projectId: ProjectId, file: FileAddress, title: string, page: string) =>
    orDieAway(asked(store.keep({ projectId, file, title, page }))),
  );

  const version = Effect.fn("Crafts.version")(function* (id: ProjectId, file: FileAddress, number: number) {
    const found = yield* orDieAway(asked(store.page(id, file, number)));
    return found?.page ?? (yield* new NoPage({ message: "There is no such version" }));
  });

  const list = Effect.fn("Crafts.list")((id: ProjectId) => orDieAway(asked(store.of(id))));

  const follow = (id: ProjectId, file: FileAddress) =>
    Stream.suspend(() => {
      let seen: Seen | undefined;
      return Stream.fromEffectSchedule(
        Effect.map(throughOutages(Effect.suspend(() => look(id, file, seen))), (now) => {
          seen = now?.seen ?? seen;
          return now?.sight;
        }),
        LOOKED_AT,
      );
    }).pipe(Stream.filter((sight) => sight !== undefined));

  return Crafts.of({ now: nowInCrafts, keep, version, list, follow });
});

export const CraftsLive = Layer.effect(Crafts, makeCrafts());
