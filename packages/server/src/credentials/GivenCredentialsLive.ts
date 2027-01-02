import { askedAnew } from "@loft/database/Moment";
import { atomically, query } from "@loft/database/statements";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { credentialNameOf, CredentialRef, OWN_STORE, plainNameOf } from "@loft/domain/Credential";
import { CredentialGrant } from "@loft/domain/CredentialGrant";
import { NotFound, Rejected } from "@loft/domain/error";
import { sentRefOf } from "@loft/domain/MessageCredential";
import type { MessageCredential, SentCredential } from "@loft/domain/MessageCredential";
import { credentialChain } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { workFrom } from "../history/workLine.ts";
import { Projects } from "../projects/Projects.ts";
import { Credentials } from "./Credentials.ts";
import type { KeptCredential } from "./Credentials.ts";
import { GivenCredentials } from "./GivenCredentials.ts";
import { valueOf } from "./newValue.ts";
import { makeOfProject } from "./offered.ts";

const asGrants = rows(CredentialGrant);
const asRefs = rows(Schema.Struct({ ref: CredentialRef }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

/** The table `thread_credentials`: which thread was given which credential. It decides nothing. */
export const makeGivenQueries = Effect.fn("makeGivenQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    /** Once, however often it is given. */
    add: (threadId: ThreadId, ref: CredentialRef) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          query(sql`
            INSERT INTO thread_credentials (thread_id, name, given_at)
            VALUES (${uuid(threadId)}, ${credentialNameOf(ref)}, ${time}) ON CONFLICT DO NOTHING
          `),
        ),
      ),
    /** What a thread was given, and all that it was begun from. */
    here: (threadId: ThreadId) =>
      sql`
        WITH RECURSIVE ${workFrom(sql, threadId)}
        SELECT DISTINCT ${`${OWN_STORE}/`} || g.name AS ref FROM thread_credentials g JOIN work w ON w.id = g.thread_id
      `.pipe(
        // Each is a right. If one cannot be read, whoever asks does not go on with the others.
        asRefs,
        query,
        Effect.map((given) => new Set(given.map(({ ref }) => ref))),
      ),
    /** The thread, and all that it was begun from. */
    line: (threadId: ThreadId) =>
      sql`WITH RECURSIVE ${workFrom(sql, threadId)} SELECT id::text FROM work`.pipe(
        asThreads,
        query,
        Effect.map((line) => new Set(line.map(({ id }) => id))),
      ),
    /** The last one first. */
    all: sql`
      SELECT thread_id::text AS "threadId", ${`${OWN_STORE}/`} || name AS ref,
        ${millisOf(sql, "given_at")} AS "givenAt"
      FROM thread_credentials ORDER BY given_at DESC, name
    `.pipe(asGrants, query),
    remove: (threadId: ThreadId, ref: CredentialRef) =>
      Effect.asVoid(
        query(
          sql`DELETE FROM thread_credentials WHERE thread_id = ${uuid(threadId)} AND name = ${credentialNameOf(ref)}`,
        ),
      ),
  };
});
export type GivenQueries = Effect.Success<ReturnType<typeof makeGivenQueries>>;

export const makeGivenCredentials = Effect.fn("makeGivenCredentials")(function* (store: GivenQueries) {
  const sql = yield* SqlClient.SqlClient;
  const credentials = yield* Credentials;
  const projects = yield* Projects;
  const ofProject = yield* makeOfProject();
  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(atomically(effect), SqlClient.SqlClient, sql);

  const find = Effect.fnUntraced(function* (ref: CredentialRef) {
    const found = (yield* credentials.list).find((one) => one.ref === ref);
    return found ?? (yield* new NotFound({ entity: "Credential", id: ref }));
  });

  const make = Effect.fnUntraced(function* (
    threadId: ThreadId,
    sent: Extract<SentCredential, { readonly _tag: "New" }>,
  ) {
    const { value: entered, zones, projectId } = sent;
    const ref = sentRefOf(sent);
    const value = yield* valueOf(ref, entered);
    const whose = projectId !== undefined ? { projectId } : zones === null ? { threadId } : {};
    yield* credentials.create({ ref, description: "", zones: zones ?? NO_ZONE, ...whose }, value);
    return yield* find(ref);
  });

  const mustFit = Effect.fnUntraced(function* (
    projectId: Thread["projectId"],
    credential: Pick<KeptCredential, "ref" | "zones" | "projectId">,
  ) {
    const { ref } = credential;
    if ((yield* ofProject(projectId))(credential)) {
      return undefined;
    }
    return yield* credential.projectId === undefined
      ? new Rejected({
          reason: { _tag: "OutsideZone" },
          detail: `${credentialNameOf(ref)} isn't available in this thread's zone. You can change its zones in the keychain.`,
        })
      : new Rejected({
          reason: { _tag: "OutsideZone" },
          detail: `${plainNameOf(ref)} belongs to another project, and this thread isn't in that. You can move it in the keychain.`,
        });
  });

  const mustBeAllowed = Effect.fnUntraced(function* (projectId: Thread["projectId"], ref: CredentialRef) {
    const said = heardIn(credentialChain(ref), yield* projects.saidIn(projectId));
    return said?.word === "never"
      ? yield* new Rejected({
          reason: { _tag: "TurnedOff" },
          detail: `The policy “${said.by.name}” doesn't let agents use ${credentialNameOf(ref)} here. You can change it in Settings, under Permissions.`,
        })
      : undefined;
  }, askedAnew);

  const give = Effect.fnUntraced(function* (
    { id, projectId }: Pick<Thread, "id" | "projectId">,
    sent: ReadonlyArray<SentCredential>,
  ) {
    const given: Array<MessageCredential> = [];
    for (const one of sent) {
      const credential = one._tag === "New" ? yield* make(id, one) : yield* find(one.ref);
      const { ref, kind, threadId } = credential;
      if (threadId === null) {
        yield* mustFit(projectId, credential);
      } else if (threadId !== id) {
        return yield* new NotFound({ entity: "Credential", id: ref });
      }
      yield* mustBeAllowed(projectId, ref);
      yield* store.add(id, ref);
      if (!given.some((other) => other.ref === ref)) {
        given.push({ ref, kind });
      }
    }
    return given;
  });

  const giveInCredentials = Effect.fn("GivenCredentials.give")(
    (thread: Pick<Thread, "id" | "projectId">, sent: ReadonlyArray<SentCredential>) =>
      sent.length === 0 ? Effect.succeed([]) : transaction(give(thread, sent)),
  );

  const here = store.here;

  const line = store.line;

  const all = store.all;

  const takeBack = Effect.fn("GivenCredentials.takeBack")(function* (threadId: ThreadId, ref: CredentialRef) {
    const credential = yield* find(ref);
    yield* store.remove(threadId, ref);
    if (credential.threadId === threadId) {
      yield* credentials.remove(ref);
    }
  }, transaction);

  return GivenCredentials.of({ give: giveInCredentials, here, line, all, takeBack });
});

export const GivenCredentialsLive = Layer.effect(
  GivenCredentials,
  Effect.flatMap(makeGivenQueries(), makeGivenCredentials),
);
