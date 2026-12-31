import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CredentialRef } from "@loft/domain/Credential";
import type { CredentialKind } from "@loft/domain/Credential";
import type { PluginPlace } from "@loft/domain/Storage";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import { Equipment } from "@loft/plugin/server/Equipment";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { StorageKinds } from "@loft/plugin/server/StorageKinds";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as ByteSource from "@loft/utils/ByteSource";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { SaveConnection } from "../src/Connection.ts";
import { Connections } from "../src/server/Connections.ts";
import { ConnectionsLive } from "../src/server/ConnectionsLive.ts";
import { ConnectionStoreTest } from "../src/server/ConnectionStoreTest.ts";
import { tools } from "../src/server/tools.ts";
import { inBucket, makeS3 } from "../src/testing/s3Server.ts";
import { PLUGIN } from "../src/topics.ts";

export const PIER = ZoneId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d01");
export const HARBOUR = ZoneId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d02");

/** Of every key here. Nothing that an agent or the app gets may have it. */
export const SECRET = "wJalrXUtnFEMI/K7MDENG";

interface Kept {
  readonly kind: CredentialKind;
  readonly zones: Zones;
  readonly username: string;
}
const keychain = new Map<CredentialRef, Kept>();
/** Puts a key into the keychain, in no zone if none is said. */
export const kept = (name: string, more: Partial<Kept> = {}): CredentialRef => {
  const ref = CredentialRef.make(`loft/${name}`);
  keychain.set(ref, { kind: "login", zones: NO_ZONE, username: "AKID", ...more });
  return ref;
};
const find = (ref: CredentialRef) =>
  Effect.suspend(() => {
    const found = keychain.get(ref);
    return found === undefined
      ? Effect.fail(new CredentialMissing({ ref, detail: "It is gone" }))
      : Effect.succeed(found);
  });

/** Where Loft keeps its own files, which a test adds to. */
export const storages: Array<PluginPlace> = [];
export const storageIn = (bucket: string, prefix: string) =>
  inBucket({ endpoint: "https://elsewhere.example", region: "auto", bucket, prefix }, kept("storage"));
/** What was said of connections and buckets to who has the settings. */
export const said: Array<string> = [];

/** Connections over a store in memory. */
export const S3Here = ConnectionsLive.pipe(
  Layer.provideMerge(ConnectionStoreTest),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(Keychain, {
        about: find,
        read: (ref) =>
          Effect.map(find(ref), ({ username }) => ({ token: Redacted.make(SECRET), username, connection: null })),
      }),
      Layer.mock(Equipment, {
        renamed: ({ kind, name }, next) => Effect.sync(() => void said.push(`${kind}/${name} is ${next}`)),
        forget: ({ kind, name }) => Effect.sync(() => void said.push(`${kind}/${name} is gone`)),
      }),
      Layer.mock(StorageKinds, { places: Effect.succeed(storages) }),
      SecureRandom.layerWebCrypto,
      WithoutDatabase,
      NodeHttpClient.layerUndici,
    ),
  ),
);

/** A service, and a connection to it that is called so. */
export const connected = Effect.fnUntraced(function* (name: string, more: Partial<SaveConnection> = {}) {
  const s3 = makeS3();
  const endpoint = yield* serveHere(s3.answer);
  const connections = yield* Connections;
  const connection = yield* connections.save({
    id: null,
    name,
    endpoint,
    region: "auto",
    credential: kept(name),
    hasAll: false,
    except: [],
    zones: onlyIn(PIER),
    ...more,
  });
  return { ...s3, endpoint, connections, connection };
});

export const bytesOf = (text: string) => new TextEncoder().encode(text);

/** An agent with files in its environment `boat`, by their paths. */
export const agentHere = Effect.gen(function* () {
  const loft = yield* makePluginHost(PLUGIN);
  const onBoat = new Map<string, Uint8Array>();
  const Files = Layer.mock(ProjectFiles, {
    take: ({ path }) => {
      const found = onBoat.get(path);
      return found === undefined
        ? Effect.fail(Tool.failed(`No file ${path}`))
        : Effect.succeed(ByteSource.fromBytes(found));
    },
    put: ({ path }, content) =>
      Effect.map(Stream.mkUint8Array(ByteSource.content(content)), (bytes) => void onBoat.set(path, bytes)),
  });
  yield* Layer.build(tools.pipe(Layer.provide(Files), Layer.provide(loft.layer)));
  const thread = yield* loft.thread();
  return {
    onBoat,
    /** Gives it these, by the keys of their rows. */
    equip: (...rows: ReadonlyArray<string>) =>
      loft.equip(thread.projectId, ...rows.map((row) => ({ kind: PLUGIN, name: row, row, isMain: false }))),
    use: (tool: string, input: object = {}) => loft.use(thread, `s3__${tool}`, input),
    intended: (tool: string, input: object) => loft.intended(thread, `s3__${tool}`, input),
  };
});
