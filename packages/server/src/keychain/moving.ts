import { atomically, query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { credentialNameOf, credentialRefOf, plainNameOf, refInProject } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import type { CredentialHome, CredentialMove } from "@loft/domain/CredentialMove";
import { ProjectId } from "@loft/domain/Project";
import { insideOf } from "@loft/domain/projectTree";
import type { SecretUser } from "@loft/domain/Secret";
import { areSame, isIn, NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Credentials } from "../credentials/Credentials.ts";
import type { KeptCredential } from "../credentials/Credentials.ts";
import { Projects } from "../projects/Projects.ts";
import { isNamedIn, makeUsers } from "./users.ts";
import type { CredentialUserHere } from "./users.ts";

const asThreads = rows(
  Schema.Struct({ projectId: ProjectId, title: Schema.String, server: Schema.NullOr(Schema.String) }),
);

const userOf = ({ way: _way, zones: _zones, ...user }: CredentialUserHere): SecretUser => user;

/** What people do to have a credential be for others than now: a project, or zones. */
export const makeMoving = Effect.fn("makeMoving")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const credentials = yield* Credentials;
  const projects = yield* Projects;
  const users = yield* makeUsers();

  /** Threads that have used it or were given it, and the servers that one has given it to. */
  const threadsWith = Effect.fnUntraced(function* (ref: CredentialRef) {
    return yield* query(
      asThreads(sql`
        SELECT t.project_id::text AS "projectId", t.title, s.server FROM threads t JOIN projects p ON p.id = t.project_id
        JOIN (
          SELECT thread_id, NULL AS server FROM credential_uses WHERE secret = ${ref}
          UNION SELECT thread_id, NULL FROM thread_credentials WHERE name = ${credentialNameOf(ref)}
          UNION SELECT thread_id, name FROM thread_mcp_servers WHERE credential = ${ref}
            OR EXISTS (SELECT 1 FROM jsonb_each_text(at->'credentials') WHERE value = ${ref})
        ) s ON s.thread_id = t.id
        WHERE p.deleted_at IS NULL AND t.parent_id IS NULL ORDER BY t.updated_at DESC, s.server
      `),
    );
  });

  const placeFor = Effect.fnUntraced(function* (ref: CredentialRef, to: CredentialHome) {
    const name = plainNameOf(ref);
    if (to._tag === "Zones") {
      return { to: credentialRefOf(name), projectId: null, zones: to.zones };
    }
    yield* projects.get(to.projectId);
    return { to: refInProject(name, to.projectId), projectId: to.projectId, zones: NO_ZONE };
  });
  type Home = Effect.Success<ReturnType<typeof placeFor>>;
  const isAt = (one: KeptCredential, home: Home) =>
    one.ref === home.to &&
    one.threadId === null &&
    (one.projectId ?? null) === home.projectId &&
    areSame(one.zones, home.zones);

  const find = Effect.fnUntraced(function* (ref: CredentialRef) {
    const all = yield* credentials.list;
    return { all, one: all.find((other) => other.ref === ref) };
  });

  const losing = Effect.fnUntraced(function* ({ ref, threadId, projectId, zones }: KeptCredential, home: Home) {
    const all = yield* projects.list;
    const thoseWith = (whose: Pick<Home, "projectId" | "zones">) =>
      new Set(
        whose.projectId === null
          ? all.filter(({ zoneId }) => isIn(whose.zones, zoneId)).map(({ id }) => id)
          : [whose.projectId, ...insideOf(all, whose.projectId).map(({ id }) => id)],
      );
    // One of a thread has been used in no other.
    const had =
      threadId === null ? thoseWith({ projectId: projectId ?? null, zones }) : new Set(all.map(({ id }) => id));
    const has = thoseWith(home);
    const lost = new Set([...had].filter((id) => !has.has(id)));
    /** What says so for more than one project loses it if any of them does. */
    const isLost = (id: ProjectId | undefined) => (id === undefined ? lost.size > 0 : lost.has(id));
    const chosen = home.projectId === null ? [] : (yield* users.choosing).filter(([used]) => used === ref);
    const signing = (yield* users.signing).filter((one) => one.ref === ref);
    const told = (yield* users.told).filter(({ text }) => isNamedIn(text, ref));
    const threads = (yield* threadsWith(ref)).filter((one) => isLost(one.projectId));
    const loses: ReadonlyArray<SecretUser> = [
      ...chosen.map(([, user]) => userOf(user)),
      ...[...signing, ...told].filter((one) => isLost(one.projectId)).map(({ as }) => userOf(as)),
      ...threads.map(({ projectId: whose, title, server }) => ({
        kind: server === null ? "Thread" : `MCP server ${server} of the thread`,
        name: title,
        place: { page: "projects" as const, row: whose },
        needsIt: server !== null,
        holdsIt: false,
        problem: null,
      })),
    ];
    return loses;
  });

  return {
    tryMove: Effect.fn("Keychain.tryMove")(function* (ref: CredentialRef, to: CredentialHome) {
      const home = yield* placeFor(ref, to);
      const { all, one } = yield* find(ref);
      if (one === undefined) {
        return yield* new NotFound({ entity: "Credential", id: ref });
      }
      const isTaken = home.to !== ref && all.some((other) => other.ref === home.to);
      const move: CredentialMove = {
        ref: home.to,
        problem: isTaken ? `There is a credential called ${plainNameOf(ref)} there already` : null,
        loses: yield* losing(one, home),
      };
      return move;
    }),
    move: Effect.fn("Keychain.move")(function* (ref: CredentialRef, to: CredentialHome, description?: string) {
      const home = yield* placeFor(ref, to);
      const { all, one } = yield* find(ref);
      if (one === undefined) {
        // The same request may come twice.
        return all.some((other) => isAt(other, home))
          ? home.to
          : yield* new NotFound({ entity: "Credential", id: ref });
      }
      if (home.to === ref) {
        const kept = { ref, description: description ?? one.description, zones: home.zones };
        yield* Effect.andThen(
          credentials.write(kept, undefined),
          credentials.keepFor(ref, { projectId: home.projectId ?? undefined }),
        ).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql));
        return ref;
      }
      yield* Effect.catchTag(
        credentials.move(ref, { ...home, description }),
        "StoreUnavailable",
        ({ message }) => new Rejected({ reason: { _tag: "Unavailable" }, detail: message }),
      );
      return home.to;
    }),
  };
});
