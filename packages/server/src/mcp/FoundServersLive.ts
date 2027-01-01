import { ask, makeFitting, orDieAway, rows, uuid } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { MCP, refOf } from "@loft/domain/Equipment";
import { NotFound, Rejected } from "@loft/domain/error";
import type { AnswerFoundServers, FoundMcpServer } from "@loft/domain/McpFile";
import { MCP_SERVER_NAME, McpAt, McpServerName } from "@loft/domain/McpServer";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import { ProjectId } from "@loft/domain/Project";
import { onlyIn } from "@loft/domain/Zones";
import * as ByteSource from "@loft/utils/ByteSource";
import * as FreeName from "@loft/utils/FreeName";
import * as JsonText from "@loft/utils/JsonText";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Slug from "@loft/utils/Slug";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { Folders } from "../folders/Folders.ts";
import { Projects } from "../projects/Projects.ts";
import { FoundServers } from "./FoundServers.ts";
import { makeMcpKeeper } from "./keeper.ts";
import { McpRegistry } from "./McpRegistry.ts";
import { FILES, filledIn, serversInFile } from "./serversInFile.ts";
import type { ReadServer } from "./serversInFile.ts";

/** What was said of a server that a file of a project names. */
export const AnsweredServer = Schema.Struct({
  projectId: ProjectId,
  environmentId: EnvironmentId,
  /** As a full path. */
  file: Schema.String,
  entry: Schema.String,
  /** Of what stood there then. */
  digest: Schema.String,
  /** What was made of it; none where a person does not want it. */
  server: Schema.NullOr(McpServerName),
});
export type AnsweredServer = typeof AnsweredServer.Type;

export const makeAnsweredQueries = Effect.fn("makeAnsweredQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("answered_mcp_servers", AnsweredServer, "entry");
  const answered = (condition: Statement.Fragment) => sql`
    SELECT project_id::text AS "projectId", environment_id::text AS "environmentId", file, entry, digest, server
    FROM answered_mcp_servers WHERE ${condition} ORDER BY project_id, environment_id, file, entry
  `;

  return {
    all: rows(AnsweredServer)(answered(sql`true`)),
    ofProject: (id: ProjectId) => fitting(answered(sql`project_id = ${uuid(id)}`)),
    put: ({ projectId, environmentId, file, entry, digest, server }: AnsweredServer) =>
      Effect.asVoid(sql`
        INSERT INTO answered_mcp_servers (project_id, environment_id, file, entry, digest, server)
        VALUES (${projectId}, ${environmentId}, ${file}, ${entry}, ${digest}, ${server})
        ON CONFLICT (project_id, environment_id, file, entry)
        DO UPDATE SET digest = excluded.digest, server = excluded.server
      `),
  };
});

export const storedAnsweredServers = Effect.flatMap(makeAnsweredQueries(), ({ all }) => all);

const MAX_SIZE = 256 * 1024;
/** Of an environment that is awake and does not answer. */
const PATIENCE = "10 seconds";
const decodeAt = Schema.decodeUnknownEffect(McpAt);

/** One as it stands in its file now. */
interface Standing {
  readonly read: ReadServer;
  readonly folder: ProjectFolder;
  readonly environment: Environment;
  readonly file: string;
  readonly digest: string;
}

const nameOf = (entry: string): string => Slug.of(entry, MCP_SERVER_NAME.maxLength) || "server";
const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

const isOf =
  ({ environment, folder, file, read }: Standing) =>
  (one: AnsweredServer) =>
    one.environmentId === environment.id && one.file === PosixPath.join(folder.path, file) && one.entry === read.entry;

export const makeFoundServers = Effect.fn("makeFoundServers")(function* () {
  const store = yield* makeAnsweredQueries();
  const catalog = yield* Catalog;
  const digests = yield* Digest.Digest;
  const equipment = yield* Equipment;
  const files = yield* EnvironmentFiles;
  const folders = yield* Folders;
  const keeper = yield* makeMcpKeeper();
  const projects = yield* Projects;
  const registry = yield* McpRegistry;
  const oneByOne = yield* Semaphore.make(1);

  const textOf = (environment: Environment, path: string) =>
    files.openFile(environment, path, MAX_SIZE).pipe(
      Effect.flatMap((file) => Stream.mkUint8Array(ByteSource.content(file))),
      Effect.map((bytes) => new TextDecoder().decode(bytes)),
      Effect.scoped,
      Effect.timeout(PATIENCE),
      // Most folders have none, and one that sleeps is left alone.
      Effect.orElseSucceed(() => ""),
    );

  const standing = Effect.fnUntraced(function* (projectId: ProjectId) {
    const all = yield* Effect.forEach(
      yield* folders.list(projectId),
      Effect.fnUntraced(function* (folder) {
        const environment = yield* Effect.orDie(catalog.environment(folder.environmentId));
        return yield* Effect.forEach(
          FILES,
          Effect.fnUntraced(function* (file) {
            const text = yield* textOf(environment, PosixPath.join(folder.path, file));
            return yield* Effect.forEach(
              serversInFile(text, folder.path),
              Effect.fnUntraced(function* (read): Effect.fn.Return<Standing> {
                const bytes = new TextEncoder().encode(JsonText.of(read.raw));
                const digest = yield* Effect.orDie(digests.digestHex(Digest.sha256, bytes));
                return { read, folder, environment, file, digest };
              }),
            );
          }),
          { concurrency: "unbounded" },
        );
      }),
      { concurrency: 4 },
    );
    return all.flat(2);
  });

  const of = Effect.fn("FoundServers.of")(function* (projectId: ProjectId) {
    yield* projects.get(projectId);
    const [found, said, servers] = yield* Effect.all([
      standing(projectId),
      ask(store.ofProject(projectId)),
      registry.list,
    ]);
    const taken = new Set<string>(servers.map(({ name }) => name));
    return found.map((one): FoundMcpServer => {
      const { read, folder, file, digest } = one;
      const answered = said.find(isOf(one));
      // One that the person has removed since is one that they do not want.
      const server = answered?.server ?? null;
      const isThere = server !== null && taken.has(server);
      const name = isThere ? server : McpServerName.make(FreeName.among(taken, nameOf(read.entry)));
      if (!isThere) {
        taken.add(name);
      }
      const state =
        answered === undefined
          ? "new"
          : answered.digest === digest
            ? isThere
              ? "added"
              : "declined"
            : isThere
              ? "changed"
              : "new";
      const { entry, text, isCommand, wants, problem } = read;
      return { folderId: folder.id, file, entry, digest, name, text, isCommand, wants, problem, state };
    });
  }, orDieAway);

  const add = Effect.fnUntraced(function* (
    projectId: ProjectId,
    { read, folder, environment }: Standing,
    { name, state }: FoundMcpServer,
    values: AnswerFoundServers["added"][number]["values"],
  ) {
    const filled = filledIn(read.wants, values);
    if ("missing" in filled) {
      return yield* invalid(`Say first what ${filled.missing} is, for ${read.entry}`);
    }
    const { how } = read;
    if (how === undefined) {
      return yield* invalid(read.problem ?? `${read.entry} cannot be read`);
    }
    const { variables, credentials } = filled;
    const at = yield* decodeAt(
      how._tag === "Command"
        ? {
            _tag: "Command",
            environmentId: environment.id,
            command: how.command,
            folder: folder.path,
            variables,
            credentials,
          }
        : how.isThere
          ? { _tag: "AddressThere", environmentId: environment.id, url: how.url(variables) }
          : { _tag: "Address", url: how.url(variables), isPrivate: false },
    ).pipe(Effect.catchTag("SchemaError", () => invalid(`${read.entry} has no address that Loft can ask`)));
    const token = how._tag === "Address" && how.signIn !== undefined ? credentials[how.signIn] : undefined;
    const signIn = token === undefined ? ({ _tag: "None" } as const) : ({ _tag: "Credential", ref: token } as const);
    if (state === "changed") {
      const { zones } = yield* registry.get(name);
      yield* keeper.save(name, { at, signIn, zones });
      return name;
    }
    const { zoneId } = yield* projects.get(projectId);
    yield* keeper.create({ name, at, signIn, zones: onlyIn(zoneId), level: "off" });
    yield* equipment.bring(projectId, refOf(MCP, name), "person");
    return name;
  });

  return FoundServers.of({
    of,
    // One by one, as each takes a name that is free.
    answer: Effect.fn("FoundServers.answer")(
      function* ({ projectId, added, declined }) {
        const now = yield* standing(projectId);
        const find = Effect.fnUntraced(function* (wanted: (typeof declined)[number]) {
          const one = now.find(
            ({ folder, file, read }) =>
              folder.id === wanted.folderId && file === wanted.file && read.entry === wanted.entry,
          );
          if (one === undefined) {
            return yield* new NotFound({ entity: "McpServer", id: wanted.entry });
          }
          return one.digest === wanted.digest
            ? one
            : yield* invalid(`${wanted.entry} is another one by now in ${wanted.file}. Look at it again`);
        });
        const remember = ({ folder, environment, file, read, digest }: Standing, server: McpServerName | null) =>
          ask(
            store.put({
              projectId,
              environmentId: environment.id,
              file: PosixPath.join(folder.path, file),
              entry: read.entry,
              digest,
              server,
            }),
          );
        for (const wanted of added) {
          const one = yield* find(wanted);
          const known = (yield* of(projectId)).find(
            (found) => found.folderId === wanted.folderId && found.file === wanted.file && found.entry === wanted.entry,
          );
          // The request may have come twice.
          if (known !== undefined && known.state !== "added") {
            yield* remember(one, yield* add(projectId, one, known, wanted.values));
          }
        }
        for (const wanted of declined) {
          const one = yield* find(wanted);
          const before = (yield* ask(store.ofProject(projectId))).find(isOf(one));
          // What was agreed to before goes on as it was.
          yield* remember(one, before?.server ?? null);
        }
      },
      orDieAway,
      (effect) => Semaphore.withPermits(oneByOne, 1)(effect),
    ),
  });
});

export const FoundServersLive = Layer.effect(FoundServers, makeFoundServers());
