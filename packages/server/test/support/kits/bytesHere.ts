import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { AttachmentId } from "@loft/domain/Attachment";
import { CredentialRef } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { NotFound } from "@loft/domain/error";
import type { StorageId } from "@loft/domain/Storage";
import { S3 } from "@loft/plugin-s3/Bucket";
import { makeBuckets } from "@loft/plugin-s3/server/bucketStore";
import { inBucket, makeS3 } from "@loft/plugin-s3/testing/s3Server";
import { passing } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpEffect from "effect/http/HttpEffect";

import { Blobs } from "../../../src/blobs/Blobs.ts";
import { makeBlobs } from "../../../src/blobs/BlobsLive.ts";
import { makeStoredRows, newAttachment, storageStoreTest } from "../../../src/blobs/StorageStoreTest.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import { CredentialPlacesLive } from "../../../src/credentials/CredentialPlacesLive.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import type { CredentialValue } from "../../../src/credentials/value.ts";
import { MachineRecords } from "../../../src/environments/MachineRecords.ts";
import { makeMachineRecords } from "../../../src/environments/MachineRecordsLive.ts";
import { machineStoreTest } from "../../../src/environments/MachineStoreTest.ts";
import { attachmentStoreTest } from "../../../src/files/AttachmentStoreTest.ts";
import { StoredFiles } from "../../../src/files/StoredFiles.ts";
import type { StoredFileId } from "../../../src/files/StoredFiles.ts";
import { makeStoredFiles } from "../../../src/files/StoredFilesLive.ts";
import { storedFileStoreTest } from "../../../src/files/StoredFileStoreTest.ts";
import { Uploads } from "../../../src/files/Uploads.ts";
import { makeUploads } from "../../../src/files/UploadsLive.ts";
import { uploadStoreTest } from "../../../src/files/UploadStoreTest.ts";
import { PluginRegistry, PluginRegistryLive } from "../../../src/registry/PluginRegistry.ts";
import { SecretsLive } from "../../../src/secrets/SecretsLive.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";
import { DiskRoom } from "../../../src/site/NodeDiskRoom.ts";
import { Storages } from "../../../src/storages/Storages.ts";
import { makeStorages } from "../../../src/storages/StoragesLive.ts";

export const MB = 1024 * 1024;

/** Bytes that differ everywhere, and begin with words that nobody but Loft is to read. */
export const bytesOf = (size: number, seed: number): Uint8Array => {
  const words = new Uint32Array(Math.ceil(size / 4));
  let state = seed;
  for (let at = 0; at < words.length; at += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    words[at] = state;
  }
  const bytes = new Uint8Array(words.buffer, 0, size);
  bytes.set(new TextEncoder().encode("a-telling-secret").subarray(0, size));
  return bytes;
};
export const isSame = (one: Uint8Array, other: Uint8Array): boolean => Buffer.compare(one, other) === 0;
/** With one of its bits turned, as a bucket may break it. */
export const broken = (bytes: Uint8Array): Uint8Array =>
  bytes.map((byte, at) => (at === Math.min(40, bytes.length - 1) ? byte ^ 1 : byte));

type Ways = Parameters<typeof makeS3>;
type Has = Storages | StoredFiles | Uploads | Blobs | PluginRegistry;

/** Rows in memory, a folder, and buckets that answer within this process. They outlive the servers that use them. */
export const makeBytesPlace = Effect.fnUntraced(function* () {
  const rows = makeStoredRows();
  const answers = new Map<string, ReturnType<typeof HttpEffect.toWebHandler>>();
  const keychain = new Map<CredentialRef, CredentialValue>();
  /** The keys of SSH among them that are listed, by the zones that they are for. */
  const zoned = new Map<CredentialRef, ReadonlyArray<ZoneId>>();
  const uses: Array<{ readonly ref: string; readonly by: string; readonly at?: string | undefined }> = [];
  const Around = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
  const platform = yield* Layer.build(Around);
  const path = yield* Effect.provideContext(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped({ prefix: "loft-bytes-" })),
    platform,
  );

  /** Nothing goes anywhere: whoever is called by no name here is not there. */
  const fetchHere = (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const answer = answers.get(new URL(request.url).host);
    return answer === undefined ? Promise.reject(new TypeError(`Nobody is at ${request.url}`)) : answer(request);
  };
  /** The disk of the server itself. */
  const ownDisk = { free: () => 50 * 1024 ** 3, size: 100 * 1024 ** 3 };
  /** How many go on now, to a bucket or to the folder. */
  let writes = 0;
  const makeCountedBlobs = Effect.map(makeBlobs(), (blobs) =>
    Blobs.of({
      ...blobs,
      at: (id) => {
        const there = blobs.at(id);
        return {
          ...there,
          put: (...what) =>
            Effect.acquireUseRelease(
              Effect.sync(() => (writes += 1)),
              () => there.put(...what),
              () => Effect.sync(() => (writes -= 1)),
            ),
        };
      },
    }),
  );
  const Stores = Layer.mergeAll(
    storageStoreTest(rows),
    uploadStoreTest(rows),
    attachmentStoreTest(rows),
    machineStoreTest(rows),
  );
  const read = (ref: CredentialRef) => {
    const value = keychain.get(ref);
    return value === undefined ? Effect.fail(new NotFound({ entity: "Credential", id: ref })) : Effect.succeed(value);
  };
  const Others = Layer.mergeAll(
    WithoutDatabase,
    Layer.succeed(DataDirectory, { path }),
    Layer.succeed(DiskRoom, () => Effect.sync(() => ({ free: ownDisk.free(), size: ownDisk.size }))),
    Layer.mock(Credentials, {
      list: Effect.sync(() =>
        [...zoned].map(([ref, zoneIds]) => ({
          ref,
          kind: "ssh" as const,
          description: "",
          zones: onlyIn(...zoneIds),
          createdAt: 0,
          changedAt: null,
          notRenewed: null,
          threadId: null,
        })),
      ),
      read,
      current: read,
    }),
    Layer.mock(CredentialUses, {
      record: (ref, { by, at }) => Effect.sync(() => void uses.push({ ref, by, at })),
    }),
    // Asked for at each request, by whoever makes it.
    Layer.effect(
      HttpClient.HttpClient,
      Effect.map(
        HttpClient.HttpClient,
        HttpClient.transform((request) => Effect.provideService(request, FetchHttpClient.Fetch, fetchHere)),
      ),
    ).pipe(Layer.provide(FetchHttpClient.layer)),
  );
  /** With buckets, as the plugin brings them. */
  const Kinds = Layer.effectDiscard(
    Effect.flatMap(PluginRegistry, ({ storageKinds: { register } }) => Effect.flatMap(makeBuckets(), register)),
  ).pipe(Layer.provideMerge(PluginRegistryLive));
  /** The services of files and storages as they are, and what they stand on. */
  const server = Layer.effect(Storages, makeStorages()).pipe(
    Layer.provideMerge(Layer.effect(Uploads, makeUploads())),
    Layer.provideMerge(Layer.effect(StoredFiles, makeStoredFiles(storedFileStoreTest(rows)))),
    Layer.provideMerge(Layer.effect(Blobs, makeCountedBlobs)),
    Layer.provideMerge(Kinds),
    Layer.provideMerge(Layer.effect(MachineRecords, makeMachineRecords())),
    Layer.provideMerge(Layer.merge(Stores, SecretsLive)),
    Layer.provideMerge(CredentialPlacesLive),
    Layer.provideMerge(Others),
    Layer.provideMerge(Layer.succeedContext(platform)),
  );

  /** A bucket, and what signs in to it. */
  const bucket = ({ username = "AKID", ways = [] }: { readonly username?: string; readonly ways?: Ways } = {}) =>
    Effect.sync(() => {
      const host = `bucket-${answers.size + 1}.test`;
      const { objects, answer } = makeS3(...ways);
      answers.set(host, HttpEffect.toWebHandler(answer));
      const credential = CredentialRef.make(`loft/${host}`);
      keychain.set(credential, { _tag: "Login", username, password: Redacted.make("secret") });
      const settings = { endpoint: `http://${host}`, region: "auto", bucket: "box", prefix: "loft/" };
      return { place: inBucket(settings, credential), settings, objects, credential };
    });
  /** The same address by another name. */
  const alias = (endpoint: string) =>
    Effect.gen(function* () {
      const answer = yield* Effect.orDie(Effect.fromNullishOr(answers.get(new URL(endpoint).host)));
      const host = `also-${answers.size + 1}.test`;
      answers.set(host, answer);
      return `http://${host}`;
    });
  return {
    rows,
    server,
    bucket,
    alias,
    /** Lets time go by, but none while something is written: that takes real time, and Loft gives up on it in the end. */
    passing:
      (time: Duration.Input) =>
      <A, E, R>(look: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
        Effect.suspend(() => (writes > 0 ? look : passing(time)(look))),
    /** What is stored of credentials, by which services sign in. */
    keychain,
    zoned,
    /** What was used of them. */
    uses,
    ownDisk,
  };
});

/** Files and where they are, without a server of Loft: the services as they are, in such a place. */
export const makeBytesHere = Effect.fnUntraced(function* () {
  const { rows, server, bucket, alias, passing: passingHere } = yield* makeBytesPlace();
  /** Another server on the same rows, until the scope closes. */
  const start = Effect.map(
    Layer.build(server),
    (services) =>
      <A, E, R>(use: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Has>> =>
        Effect.provideContext(use, Context.pick(Storages, StoredFiles, Uploads, Blobs, PluginRegistry)(services)),
  );
  const first = yield* Scope.fork(yield* Effect.scope);
  const run = yield* Scope.provide(start, first);

  const storage = (id: StorageId) =>
    run(
      Effect.gen(function* () {
        const all = yield* (yield* Storages).list;
        return yield* Effect.orDie(Effect.fromNullishOr(all.find((one) => one.id === id)));
      }),
    );
  /** Makes it a storage. */
  const add = Effect.fnUntraced(function* (name: string, ...how: Parameters<typeof bucket>) {
    const made = yield* bucket(...how);
    return { ...made, id: yield* run(Effect.flatMap(Storages, (storages) => storages.add(name, made.place))) };
  });
  /** One that new files go to. */
  const keepIn = Effect.fnUntraced(function* (...how: Parameters<typeof add>) {
    const made = yield* add(...how);
    yield* run(Effect.flatMap(Storages, (storages) => storages.use(made.id)));
    return made;
  });

  const read = (id: StoredFileId) =>
    run(
      Effect.gen(function* () {
        const file = yield* (yield* StoredFiles).open(id);
        return yield* Stream.mkUint8Array(ByteSource.content(file));
      }),
    );
  const fileOf = (id: AttachmentId) => Effect.orDie(Effect.fromNullishOr(rows.attachments.get(id)?.fileId));
  /** Stores one, and an attachment that refers to it. */
  const attach = Effect.fnUntraced(function* (name: string, content: Uint8Array) {
    const { id: fileId } = yield* run(
      Effect.flatMap(StoredFiles, (files) => files.keep(Stream.make(content), 100 * MB)),
    );
    const id = AttachmentId.make(crypto.randomUUID());
    rows.attachments.set(id, newAttachment({ id, name, fileId }));
    return id;
  });

  const { storageKinds: kinds } = yield* run(PluginRegistry);
  const buckets = yield* kinds.get(S3);

  return {
    rows,
    run,
    start,
    /** The plugin of buckets, in the server that `run` asks: it goes, and is there again until the scope closes. */
    plugin: { goes: Effect.scoped(kinds.register({ ...buckets })), comes: kinds.register(buckets) },
    /** Ends the server that `run` asks. It can still be asked, and does nothing by itself any more. */
    end: Effect.andThen(Scope.close(first, Exit.void), kinds.register(buckets)),
    bucket,
    add,
    keepIn,
    storage,
    /** The folder of the server. */
    folder: Effect.map(
      run(Effect.flatMap(Storages, ({ list }) => list)),
      (all) => all.flatMap(({ id, place }) => (place._tag === "Folder" ? [id] : []))[0],
    ).pipe(Effect.flatMap(Effect.fromNullishOr), Effect.orDie),
    alias,
    passing: passingHere,
    attach,
    /** Many small ones, of which each is another one. */
    many: (count: number, seed: number) =>
      Effect.forEach(
        Array.from({ length: count }, (_, nth) => bytesOf(2000 + nth, seed)),
        (content, nth) => Effect.map(attach(`${nth}.bin`, content), (id) => ({ id, content })),
      ),
    read,
    /** What somebody has who opens it now. */
    attached: (id: AttachmentId) => Effect.flatMap(fileOf(id), read),
    fileOf,
    /** The names of what is stored of files. */
    namesIn: (id: StorageId) => run(Effect.flatMap(Blobs, (blobs) => blobs.at(id).list("files/"))),
  };
});
export type BytesHere = Effect.Success<ReturnType<typeof makeBytesHere>>;
