import { atomically, passingOver, query, throughOutages } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { runUpgrades } from "@loft/database/upgrades";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { clustered } from "../cluster/config.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { KnownHostFiles } from "./KnownHostFiles.ts";

const [ENVIRONMENTS, GIT] = ["known_hosts", "git_known_hosts"] as const;
type Name = typeof ENVIRONMENTS | typeof GIT;

const asLines = rows(Schema.Struct({ line: Schema.String }));

const linesIn = (text: string) => text.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));
const textOf = (lines: ReadonlyArray<string>) => lines.map((line) => `${line}\n`).join("");

/** Whether a host has one key in one of these lines, and another one of the same kind in the other. */
const contradicts = (line: string) => {
  const [host, type, key] = line.split(/\s+/);
  return (other: string) => {
    const [otherHost, otherType, otherKey] = other.split(/\s+/);
    return host === otherHost && type === otherType && key !== otherKey;
  };
};

/** One server alone has them in its files, where a person may change them. */
export const makeOwnKnownHosts = Effect.fn("makeOwnKnownHosts")(function* () {
  const { path } = yield* DataDirectory;

  const environments = Effect.succeed(`${path}/${ENVIRONMENTS}`);
  const add = identity;
  const forGit = Effect.fn("KnownHostFiles.forGit")(() => Effect.succeed(`${path}/${GIT}`));

  return KnownHostFiles.of({ environments, add, forGit });
});

export const KnownHostFilesAlone = Layer.effect(KnownHostFiles, makeOwnKnownHosts());

/** Of several servers the table `known_hosts` has them, and the files are made from it. */
export const makeSharedKnownHosts = Effect.fn("makeSharedKnownHosts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const changes = yield* Changes;
  const { path: dataDir } = yield* DataDirectory;
  const own = yield* Effect.scope;
  const inTurn = yield* Semaphore.make(1);

  const kept = Effect.fnUntraced(function* (name: Name) {
    const all = yield* query(asLines(sql`SELECT line FROM known_hosts WHERE name = ${name} ORDER BY line`));
    return all.map(({ line }) => line);
  });

  const read = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("")),
      Effect.map(linesIn),
      Effect.orDie,
    );

  /** Answers with those that were not taken, as another server has met the host with another key. */
  const take = Effect.fnUntraced(
    function* (name: Name, lines: ReadonlyArray<string>) {
      yield* query(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`loft: ${name}`}, 0))`);
      const known = yield* kept(name);
      const refused = lines.filter((line) => known.some(contradicts(line)));
      yield* Effect.forEach(
        lines.filter((line) => !refused.includes(line)),
        (line) => query(sql`INSERT INTO known_hosts (name, line) VALUES (${name}, ${line}) ON CONFLICT DO NOTHING`),
        { discard: true },
      );
      return refused;
    },
    atomically,
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  const write = Effect.fnUntraced(function* (name: Name) {
    const file = `${dataDir}/${name}`;
    const lines = yield* kept(name);
    const text = textOf(lines);
    if ((yield* Effect.orElseSucceed(fs.readFileString(file), () => undefined)) !== text) {
      yield* fs.writeFileString(`${file}.new`, text, { mode: 0o600 });
      yield* fs.rename(`${file}.new`, file);
    }
    return { file, lines };
  }, Effect.orDie);
  const writeBoth = Semaphore.withPermits(inTurn, 1)(Effect.andThen(write(ENVIRONMENTS), write(GIT)));

  // The server that was alone before brings what it knew. A new one has nothing, and may well start first.
  const alone = yield* Effect.forEach([ENVIRONMENTS, GIT], (name) =>
    Effect.map(read(`${dataDir}/${name}`), (lines) => ({ name, lines })),
  );
  if (alone.some(({ lines }) => lines.length > 0)) {
    const bring = {
      name: "shared-known-hosts",
      kind: "upgrade",
      run: Effect.forEach(alone, ({ name, lines }) => take(name, lines), { discard: true }),
    } as const;
    yield* Effect.orDie(Effect.provideService(runUpgrades({ _tag: "Core" }, [bring]), SqlClient.SqlClient, sql));
  }
  yield* writeBoth;
  // A connection that is made again by itself goes by the file as it is then.
  yield* changes.topics.pipe(
    Stream.filter((told) => told.includes("environments")),
    Stream.runForEach(() => throughOutages(writeBoth).pipe(passingOver("The known hosts were not written"))),
    Effect.forkScoped,
  );

  const environments = write(ENVIRONMENTS).pipe(
    Semaphore.withPermits(inTurn, 1),
    Effect.map(({ file }) => file),
  );

  const add = Effect.fn("KnownHostFiles.add")(
    function* <E>(adding: Effect.Effect<void, E>) {
      const { file, lines } = yield* write(ENVIRONMENTS);
      yield* adding;
      const added = (yield* read(file)).filter((line) => !lines.includes(line));
      return yield* take(ENVIRONMENTS, added);
    },
    // With what the other server was told meanwhile it is refused there.
    Effect.repeat({ while: (refused) => refused.length > 0 }),
    Effect.asVoid,
    Semaphore.withPermits(inTurn, 1),
  );

  const keepMet = Effect.fnUntraced(
    function* (met: ReadonlyArray<string>) {
      const refused = yield* take(GIT, met);
      if (refused.length > 0) {
        yield* Effect.logWarning("Two servers met a Git host with different keys", { refused });
      }
    },
    throughOutages,
    passingOver("The key of a Git host was not kept"),
  );

  const forGit = Effect.fn("KnownHostFiles.forGit")(function* (folder: string) {
    const file = `${folder}/${GIT}`;
    const before = yield* kept(GIT);
    yield* Effect.orDie(fs.writeFileString(file, textOf(before), { mode: 0o600 }));

    yield* Effect.addFinalizer(
      Effect.fnUntraced(function* () {
        const met = (yield* read(file)).filter((line) => !before.includes(line));
        if (met.length > 0) {
          yield* Effect.forkIn(keepMet(met), own);
        }
      }),
    );
    return file;
  });

  return KnownHostFiles.of({ environments, add, forGit });
});

export const KnownHostFilesLive = Layer.unwrap(
  Effect.map(Effect.orDie(clustered), (isClustered) =>
    isClustered ? Layer.effect(KnownHostFiles, makeSharedKnownHosts()) : KnownHostFilesAlone,
  ),
);
