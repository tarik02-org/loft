import * as Api from "@distilled.cloud/s3";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ThreadId } from "@loft/domain/Thread";
import { isInNone, zonesWithoutKey } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { Equipment, instanceName } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import { StorageKinds } from "@loft/plugin/server/StorageKinds";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as HttpClient from "effect/http/HttpClient";

import { BucketId, ConnectionId, S3Problem, SaveBucket } from "../Connection.ts";
import type { OpenBucket, S3Connection } from "../Connection.ts";
import { PLUGIN } from "../topics.ts";
import { closedBy, isClosed } from "./closed.ts";
import type { Closed } from "./closed.ts";
import { Connections } from "./Connections.ts";
import type { For, Reached } from "./Connections.ts";
import { ConnectionStore } from "./ConnectionStore.ts";
import { refusalOf, S3Refusal } from "./refusal.ts";
import { signedAs } from "./signedAs.ts";

const problem = (detail: string) => new S3Problem({ detail });
const toProblem = ({ detail }: S3Refusal) => Effect.fail(problem(detail));
const GONE = problem("The connection no longer exists");
const closedTo = (bucket: string) => `Loft keeps its own files in ${bucket}, so agents can't use it`;
const isName = Schema.is(SaveBucket.fields.bucket);

const byId = (all: ReadonlyArray<S3Connection>, id: ConnectionId) => {
  const found = all.find((one) => one.id === id);
  return found === undefined ? Effect.fail(GONE) : Effect.succeed(found);
};
const namesOf = (all: ReadonlyArray<S3Connection>, but?: string): ReadonlyArray<string> =>
  all
    .flatMap((connection) => [connection, ...connection.buckets])
    .flatMap(({ id, name }) => (id === but ? [] : [name]));
const mustBeFree = (name: string, taken: ReadonlyArray<string>) =>
  taken.some((one) => one.toLowerCase() === name.toLowerCase())
    ? Effect.fail(problem(`There is a ${name} already`))
    : Effect.void;

/** Where a request goes, and what signs it. */
interface Way extends Pick<S3Connection, "endpoint" | "region" | "credential"> {
  /** What is asked, for people and agents. */
  readonly name: string;
  readonly threadId?: ThreadId;
}

export const makeConnections = Effect.fn("makeConnections")(function* () {
  const store = yield* ConnectionStore;
  const keychain = yield* Keychain;
  const equipment = yield* Equipment;
  const storages = yield* StorageKinds;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const atomically = yield* makeAtomically;

  const closed = Effect.flatMap(storages.places, closedBy);

  const askAt = ({ name, threadId, credential, ...service }: Way): Reached["ask"] =>
    Effect.fnUntraced(function* (operation, what) {
      const { username, token } = yield* Effect.catchTag(
        keychain.read(credential, threadId),
        "CredentialMissing",
        ({ detail }) => Effect.fail(new S3Refusal({ reason: "Other", detail: `${name}: ${detail}` })),
      );
      if (username === null) {
        return yield* new S3Refusal({ reason: "Other", detail: `${credential} isn't a login with an access key` });
      }
      const key = { username, token };
      return yield* operation.pipe(
        signedAs(http, service, key),
        // BOUNDARY: All SDK operations must redact the signing credentials before exposing any of their distinct errors.
        Effect.mapError((error) => refusalOf(error, { name, what, key })),
      );
    });
  const listed = Effect.fn("Connections.listed")(function* (way: Way) {
    const pages = yield* askAt(way)(Stream.runCollect(Api.listBuckets.pages({})));
    return pages.flatMap(({ Buckets = [] }) => Buckets).flatMap(({ Name }) => (isName(Name) ? [Name] : []));
  });

  const reachedIn = (
    connection: S3Connection,
    open: OpenBucket,
    { threadId }: For,
    all: ReadonlyArray<Closed>,
  ): Reached => ({
    name: open.name,
    target: open.name,
    group: connection.name,
    about: open.about,
    bucket: open.bucket,
    prefix: open.prefix,
    closed: all,
    ask: askAt({ ...connection, name: open.name, credential: open.credential ?? connection.credential, threadId }),
  });
  /**
   * Those that agents reach because they reach all of a connection. One that has a row of its own is only reached by that:
   * its folder and what policies say of it would count for nothing otherwise. Only what the key lists is among them, and
   * not whatever else exists at the service under some name.
   */
  const othersOf = Effect.fnUntraced(function* (
    connection: S3Connection,
    { threadId }: For,
    all: ReadonlyArray<Closed>,
  ) {
    const names = yield* listed({ ...connection, threadId });
    const apart = new Set([...connection.except, ...connection.buckets.map(({ bucket }) => bucket)]);
    return names
      .filter((bucket) => !apart.has(bucket) && !isClosed(all, bucket, ""))
      .map((bucket): Reached => {
        const name = `${connection.name}/${bucket}`;
        return {
          name,
          target: connection.name,
          group: connection.name,
          about: "",
          bucket,
          prefix: "",
          closed: all,
          ask: askAt({ ...connection, name, threadId }),
        };
      });
  });

  /** The form offers only what fits. Somebody else may have changed it meanwhile. */
  const mustSign = Effect.fnUntraced(function* (credential: CredentialRef, zones: Zones, name: string) {
    const about = yield* Effect.catchTag(keychain.about(credential), "CredentialMissing", ({ detail }) =>
      Effect.fail(problem(detail)),
    );
    if (about.kind !== "login") {
      return yield* problem(`${credential} isn't a login with an access key`);
    }
    return isInNone(zonesWithoutKey(about.zones, zones))
      ? undefined
      : yield* problem(`${credential} isn't in all zones of ${name}`);
  });

  const forget = (name: string) => equipment.forget({ kind: PLUGIN, name });

  return Connections.of({
    list: ask(store.all),
    save: Effect.fn("Connections.save")(function* ({ id: known, ...said }, newId) {
      const id = known ?? ConnectionId.make(newId ?? (yield* random.uuidV4()));
      const last = (yield* ask(store.all)).find((one) => one.id === id);
      const isTried =
        last?.hasAll === true &&
        last.credential === said.credential &&
        last.endpoint === said.endpoint &&
        last.region === said.region;
      if (said.hasAll && !isTried) {
        yield* Effect.catchTag(listed(said), "S3Refusal", ({ detail }) =>
          Effect.fail(problem(`For all buckets, the access key has to be allowed to list them. ${detail}`)),
        );
      }
      yield* Effect.gen(function* () {
        const all = yield* store.all;
        const before = all.find((one) => one.id === id);
        if (known !== null && before === undefined) {
          return yield* GONE;
        }
        if (before !== undefined && before.name !== said.name) {
          return yield* problem(`${before.name} can't be renamed, as policies speak of its buckets by that name`);
        }
        yield* mustBeFree(said.name, namesOf(all, id));
        yield* mustSign(said.credential, said.zones, said.name);
        for (const bucket of before?.buckets ?? []) {
          yield* bucket.credential === null ? Effect.void : mustSign(bucket.credential, said.zones, bucket.name);
        }
        return yield* store.put({ ...said, id });
      }).pipe(atomically, orDieAway);
      return yield* byId(yield* ask(store.all), id);
    }),
    remove: Effect.fn("Connections.remove")(function* (id) {
      yield* Effect.gen(function* () {
        const connection = (yield* store.all).find((one) => one.id === id);
        if (connection === undefined) {
          return;
        }
        yield* store.remove(id);
        // Together, or another one could have the name in between, and what is said of it would be forgotten.
        yield* Effect.forEach([connection, ...connection.buckets], ({ name }) => forget(name), { discard: true });
      }).pipe(atomically, orDieAway);
    }),
    find: Effect.fn("Connections.find")(function* (id) {
      const connection = yield* byId(yield* ask(store.all), id);
      const all = yield* closed;
      const found = yield* Effect.result(listed(connection));
      if (Result.isFailure(found)) {
        return { names: [], own: [], whyNot: found.failure.detail };
      }
      const [names, own] = [false, true].map((isOwn) =>
        found.success.filter((bucket) => isClosed(all, bucket, "") === isOwn),
      );
      return { names: names ?? [], own: own ?? [], whyNot: null };
    }),
    add: Effect.fn("Connections.add")(function* (id, buckets) {
      const all = yield* closed;
      const own = buckets.find((bucket) => isClosed(all, bucket, ""));
      if (own !== undefined) {
        return yield* problem(closedTo(own));
      }
      const ids = yield* Effect.forEach(new Set(buckets), (bucket) =>
        Effect.map(random.uuidV4(), (uuid) => ({ bucket, id: BucketId.make(uuid) })),
      );
      return yield* Effect.gen(function* () {
        const before = yield* store.all;
        const connection = yield* byId(before, id);
        const taken = [...namesOf(before)];
        for (const { bucket, id: bucketId } of ids) {
          if (connection.buckets.some((one) => one.bucket === bucket && one.prefix === "")) {
            continue;
          }
          const name = instanceName(bucket, taken);
          taken.push(name);
          yield* store.putBucket(id, { id: bucketId, name, bucket, prefix: "", credential: null, about: "" });
        }
      }).pipe(atomically, orDieAway);
    }),
    saveBucket: Effect.fn("Connections.saveBucket")(function* ({ id: known, connectionId, ...said }, newId) {
      const id = known ?? BucketId.make(newId ?? (yield* random.uuidV4()));
      const connection = yield* byId(yield* ask(store.all), connectionId);
      if (isClosed(yield* closed, said.bucket, said.prefix)) {
        return yield* problem(closedTo(said.prefix === "" ? said.bucket : `${said.bucket}/${said.prefix}`));
      }
      const last = connection.buckets.find((one) => one.id === id);
      if (last?.bucket !== said.bucket || last.prefix !== said.prefix || last.credential !== said.credential) {
        const way = { ...connection, name: said.name, credential: said.credential ?? connection.credential };
        yield* askAt(way)(Api.listObjectsV2({ Bucket: said.bucket, Prefix: said.prefix, MaxKeys: 1 })).pipe(
          Effect.asVoid,
          // A key may be for writing alone.
          Effect.catchIf(
            ({ reason }) => reason === "Forbidden",
            () => Effect.void,
          ),
          Effect.catchTag("S3Refusal", toProblem),
        );
      }
      return yield* Effect.gen(function* () {
        const all = yield* store.all;
        const { zones, buckets } = yield* byId(all, connectionId);
        const before = buckets.find((one) => one.id === id);
        if (known !== null && before === undefined) {
          return yield* problem("The bucket is no longer in the list");
        }
        yield* mustBeFree(said.name, namesOf(all, id));
        yield* said.credential === null ? Effect.void : mustSign(said.credential, zones, said.name);
        yield* store.putBucket(connectionId, { ...said, id });
        return yield* before === undefined || before.name === said.name
          ? Effect.void
          : equipment.renamed({ kind: PLUGIN, name: before.name }, said.name);
      }).pipe(atomically, orDieAway);
    }),
    removeBucket: Effect.fn("Connections.removeBucket")(function* (id) {
      yield* Effect.gen(function* () {
        const bucket = (yield* store.all).flatMap(({ buckets }) => buckets).find((one) => one.id === id);
        if (bucket !== undefined) {
          yield* store.removeBucket(id);
          yield* forget(bucket.name);
        }
      }).pipe(atomically, orDieAway);
    }),
    reachable: Effect.fn("Connections.reachable")(function* (by) {
      const [connections, all] = [yield* ask(store.all), yield* closed];
      const own = connections.flatMap((connection) =>
        connection.buckets
          .filter(({ id, bucket, prefix }) => by.rows.has(id) && !isClosed(all, bucket, prefix))
          .map((open) => reachedIn(connection, open, by, all)),
      );
      const others = yield* Effect.forEach(
        connections.filter(({ id, hasAll }) => hasAll && by.rows.has(id)),
        (connection) => Effect.result(othersOf(connection, by, all)),
        { concurrency: 4 },
      );
      return {
        buckets: [...own, ...others.flatMap((one) => (Result.isSuccess(one) ? one.success : []))],
        troubles: others.flatMap((one) => (Result.isFailure(one) ? [one.failure.detail] : [])),
      };
    }),
    reach: Effect.fn("Connections.reach")(function* (name, by) {
      const [connections, all] = [yield* ask(store.all), yield* closed];
      for (const connection of connections) {
        const open = connection.buckets.find((one) => one.name === name && by.rows.has(one.id));
        if (open !== undefined) {
          return isClosed(all, open.bucket, open.prefix)
            ? yield* new S3Refusal({ reason: "Forbidden", detail: closedTo(name) })
            : reachedIn(connection, open, by, all);
        }
        if (connection.hasAll && by.rows.has(connection.id) && name.startsWith(`${connection.name}/`)) {
          const found = (yield* othersOf(connection, by, all)).find((one) => one.name === name);
          if (found !== undefined) {
            return found;
          }
        }
      }
      return yield* new S3Refusal({
        reason: "NoBucket",
        detail: `There is no bucket ${name} here. \`s3__buckets\` names those that you can use.`,
      });
    }),
  });
});

export const ConnectionsLive = Layer.effect(Connections, makeConnections());
