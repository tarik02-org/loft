import { asked, orDieAway } from "@loft/database/Store";
import type { EngineId } from "@loft/domain/Engine";
import type { Environment } from "@loft/domain/Environment";
import type { HarnessKindId, HarnessRepository } from "@loft/domain/Harness";
import type { ReleaseInfo, UpdateSettings } from "@loft/domain/Update";
import { HARNESSES, updatableId } from "@loft/domain/Updatable";
import { isOlder } from "@loft/plugin/server/HarnessHome";
import type { HarnessPlace, HarnessProgram } from "@loft/plugin/server/Harnesses";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import type { TellStep } from "@loft/plugin/server/Updatables";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Fnv1a from "effect/encoding/Fnv1a";

import type { HarnessStore, StoredHarness } from "./HarnessStore.ts";
import { versionOf } from "./releaseFiles.ts";
import type { ProgramRelease, RepositoryPrograms } from "./RepositoryPrograms.ts";

/** One whose program Loft has installed, for which its maker may have a newer version. */
export interface HarnessUpdate {
  readonly name: string;
  /** Of its program: `Claude Code`. */
  readonly title: string;
  readonly at: string;
  readonly version: string;
  readonly newer: string | undefined;
  readonly notes: ProgramRelease["notes"];
  readonly release?: ReleaseInfo | undefined;
  readonly engine: EngineId;
  readonly update: (tell: TellStep) => Effect.Effect<void, UpdateFailed>;
}

interface Known {
  readonly one: StoredHarness;
  readonly program: HarnessProgram;
  readonly engine: EngineId;
}

export const pinnedVersion = ({ name, state, chosen, program, repository }: StoredHarness, updates?: UpdateSettings) =>
  program === null && repository === null && updates?.exceptions?.[updatableId(HARNESSES, name)] === "manual"
    ? state !== null && "version" in state
      ? state.version
      : (chosen ?? undefined)
    : undefined;

/** A manual pin also keeps the installed program when a newer one comes with the plugin. */
export const chosenOver = (
  { version }: Pick<HarnessProgram, "version">,
  one: StoredHarness,
  updates?: UpdateSettings,
): string | undefined => {
  const { chosen, program } = one;
  if (program !== null) {
    return undefined;
  }
  const pinned = pinnedVersion(one, updates);
  if (pinned !== undefined) {
    return pinned === version ? undefined : pinned;
  }
  return chosen !== null && isOlder(version, chosen) ? chosen : undefined;
};

/** The folder of a release: also that of another file, or of another repository, is another program. */
const folderOf = ({ address, file }: HarnessRepository, tag: string) =>
  `${tag.replaceAll(/[^\w.+-]/g, "-").replace(/^\./, "-")}-${Fnv1a.hash32(`${address} ${file}`).toString(16)}`;

/** Which program one has on its host, and what brings it if that is not the plugin. */
export const programOf = (
  repositories: RepositoryPrograms["Service"],
  kind: Pick<HarnessProgram, "version">,
  one: StoredHarness,
  updates?: UpdateSettings,
): Pick<HarnessPlace, "program" | "version" | "given"> => {
  const { repository, chosen, program } = one;
  return repository === null || chosen === null
    ? { program, version: chosenOver(kind, one, updates) }
    : {
        program: null,
        version: folderOf(repository, chosen),
        given: (file, tell) => repositories.get(repository, chosen, file, tell),
      };
};

const unknown = (name: string) => (error: { readonly message: string }) =>
  Effect.logInfo("Nobody knows the newest version of a program", { name, why: error.message });

/** How far it is, twice for what the page asks for once. */
const OFTEN = Schedule.spaced("1 second");

/** Newer versions of the programs that Loft brings to hosts, beside those that their plugins were made with. */
export const makeHarnessUpdates = ({
  store,
  repositories,
  known,
  environments,
  changed,
}: {
  readonly repositories: RepositoryPrograms["Service"];
  readonly store: HarnessStore["Service"];
  /** Of the kinds that run, and that are on. */
  readonly known: Effect.Effect<ReadonlyArray<Known>>;
  readonly environments: Effect.Effect<ReadonlyArray<Environment>>;
  readonly changed: Effect.Effect<void>;
}) => {
  const newest = new Map<HarnessKindId, Pick<ProgramRelease, "tag" | "notes" | "release">>();
  /** By the name of the harness: what the newest release of its repository calls itself. */
  const released = new Map<string, ProgramRelease>();
  /** Those whose newer one is only tried: nobody asks the one before meanwhile, which would tidy that away. */
  const trying = new Set<string>();

  const update = (
    { one, program }: Known,
    environment: Environment,
    { version, newer, chosen }: { readonly version: string; readonly newer: string; readonly chosen: string },
  ) =>
    Effect.fn("Harnesses.update")(
      function* (tell: TellStep) {
        trying.add(one.name);
        const failed = (why: string) =>
          new UpdateFailed({ detail: `${newer} doesn't work there, so ${version} stays. ${why}` });
        const own =
          one.repository === null && chosen !== program.version
            ? { program: null, version: chosen }
            : programOf(repositories, program, { ...one, chosen });
        const place = { environment, folder: one.folder, ...own, isTried: true } as const;
        yield* tell("Downloading");
        const { state, models } = yield* program.look(place).pipe(
          Effect.tap(({ state: now }) => (now._tag === "Getting" ? tell("Downloading", now.part) : Effect.void)),
          Effect.repeat({ while: ({ state: now }) => now._tag === "Getting", schedule: OFTEN }),
          Effect.catchTag("EnvironmentUnavailable", ({ message }) => failed(message)),
        );
        if (state._tag === "Failed") {
          return yield* failed(state.detail);
        }
        // A repository calls its releases as it likes.
        if (!("version" in state) || (one.repository === null && state.version !== newer)) {
          return yield* failed("It is another version than expected.");
        }
        // One that knows the account no more, or does not say what it has, is of no use for agents.
        if (one.state?._tag === "Ready" && (state._tag !== "Ready" || models === undefined)) {
          return yield* failed("It doesn't answer as the version before does.");
        }
        yield* asked(store.choose(one, chosen));
        yield* asked(store.say(one, { state, models: models ?? one.models }));
        return yield* changed;
      },
      orDieAway,
      Effect.ensuring(Effect.sync(() => trying.delete(one.name))),
    );

  return {
    isTrying: (name: string) => trying.has(name),
    all: Effect.gen(function* () {
      const there = yield* environments;
      return (yield* known).flatMap((each): ReadonlyArray<HarnessUpdate> => {
        const { one, program, engine } = each;
        const environment = there.find(({ id }) => id === one.environmentId);
        if (one.program !== null || environment === undefined || one.state === null || !("version" in one.state)) {
          return [];
        }
        const isReleased = one.repository !== null && one.chosen !== null;
        const version = isReleased ? versionOf(one.chosen) : one.state.version;
        const candidate = isReleased ? released.get(one.name) : newest.get(program.id);
        const chosen = candidate?.tag;
        const last = chosen === undefined || !isReleased ? chosen : versionOf(chosen);
        const isNewer =
          last !== undefined &&
          (isReleased ? chosen !== one.chosen && !isOlder(last, version) : isOlder(version, last));
        const newer = isNewer ? last : undefined;
        return [
          {
            name: one.name,
            title: program.name,
            at: environment.name,
            version,
            newer,
            notes: isNewer ? candidate?.notes : undefined,
            release: isNewer ? candidate?.release : undefined,
            engine,
            update:
              newer === undefined || chosen === undefined
                ? () => Effect.void
                : update(each, environment, { version, newer, chosen }),
          },
        ];
      });
    }),
    /** Asks the makers of those that somebody has. */
    check: Effect.gen(function* () {
      const those = (yield* known).filter(({ one }) => one.program === null);
      const programs = new Map(
        those.filter(({ one }) => one.repository === null).map(({ program }) => [program.id, program]),
      );
      yield* Effect.forEach(
        those,
        ({ one: { name, repository } }) =>
          repository === null
            ? Effect.void
            : repositories.newest(repository).pipe(
                Effect.tap((release) => Effect.sync(() => released.set(name, release))),
                Effect.catchTag(["NotFound", "Rejected"], unknown(name)),
              ),
        { concurrency: 4, discard: true },
      );
      yield* Effect.forEach(
        programs.values(),
        ({ id, name, newest: ask }) =>
          ask === undefined
            ? Effect.void
            : ask.pipe(
                Effect.tap((one) => Effect.sync(() => newest.set(id, typeof one === "string" ? { tag: one } : one))),
                Effect.catchTag("SetupFailed", unknown(name)),
              ),
        { concurrency: "unbounded", discard: true },
      );
    }),
  };
};
