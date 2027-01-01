import { ask } from "@loft/database/Store";
import { requestsOf } from "@loft/plugin/server/Requests";
import * as PosixPath from "@loft/utils/PosixPath";
import { DataStore, ERRORS, Server, Upload } from "@tus/server";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { onHost, UPLOADS } from "../HostFile.ts";
import type { HostProblem, HostUntrusted } from "../Host.ts";
import { PLUGIN } from "../topics.ts";
import { HostFiles } from "./HostFiles.ts";
import { HostStore } from "./HostStore.ts";

// Files to hosts by the protocol of https://tus.io, as those to Loft itself: `packages/server/src/files/tus.ts`. What has
// come lies on the host already, beside the place that it goes to.

/** A connection can hang without closing. */
const STALLED = Duration.minutes(2);
/** What nobody goes on with is taken away from the host. */
const ABANDONED = Duration.days(1);

/** As the protocol says it. The app shows it to the person. */
interface Refusal {
  readonly status_code: number;
  readonly body: string;
}
const refuse = (status_code: number, body: string): Refusal => ({ status_code, body });

const Wanted = Schema.Struct({
  ...onHost,
  /** Whether the person has said that it may take the place of a file that is there. */
  replaces: Schema.optionalKey(Schema.Literal("yes")),
});
const decodeWanted = Schema.decodeUnknownEffect(Wanted);

export const makeTus = Effect.fn("makeTus")(function* () {
  const store = yield* HostStore;
  const files = yield* HostFiles;
  const random = yield* SecureRandom.SecureRandom;
  const runHere = Effect.runPromiseWith(yield* Effect.context());
  const run = <A>(effect: Effect.Effect<A, HostProblem | HostUntrusted | Refusal>): Promise<A> =>
    runHere(
      effect.pipe(
        Effect.tapDefect((defect) => Effect.logError("An upload to a host failed", { error: defect })),
        Effect.catchTag(["HostProblem", "HostUntrusted"], ({ message }) => Effect.fail(refuse(502, message))),
      ),
    );
  const find = Effect.fnUntraced(function* (id: string) {
    return (yield* ask(store.upload(id))) ?? (yield* Effect.fail(ERRORS.FILE_NOT_FOUND));
  });
  const forget = Effect.fnUntraced(function* ({ id, hostId, part }: Effect.Success<ReturnType<typeof find>>) {
    yield* files.remove(hostId, part);
    yield* ask(store.endUpload(id));
  });
  /** At another time than now, and by whoever comes next. */
  const tidy = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const all = yield* ask(store.abandoned(now - Duration.toMillis(ABANDONED)));
    yield* Effect.forEach(
      all,
      (one) => Effect.ignore(forget(one), { log: "Info", message: "A part of an upload is still on its host" }),
      { discard: true },
    );
  });
  const scope = yield* Effect.scope;

  const datastore = Object.assign(new DataStore(), {
    extensions: ["creation", "creation-with-upload", "termination"],
    create: (upload: Upload) =>
      run(
        Effect.gen(function* () {
          const {
            id: hostId,
            path,
            replaces,
          } = yield* Effect.catchTag(decodeWanted(upload.metadata), "SchemaError", () =>
            Effect.fail(refuse(400, "The upload has no destination")),
          );
          if (replaces === undefined && (yield* files.isThere(hostId, path))) {
            return yield* Effect.fail(refuse(422, `There is a ${PosixPath.name(path)} already`));
          }
          const part = `${PosixPath.parent(path).replace(/\/$/, "")}/.${PosixPath.name(path)}.${upload.id.slice(0, 8)}.part`;
          yield* ask(store.beginUpload({ id: upload.id, hostId, path, part, size: upload.size ?? 0 }));
          yield* Effect.forkIn(tidy, scope);
          return upload;
        }),
      ),
    write: (content: AsyncIterable<Uint8Array>, id: string, from: number) =>
      run(
        Effect.gen(function* () {
          const { hostId, part, path, size, written } = yield* find(id);
          if (from !== written) {
            return yield* Effect.fail(ERRORS.INVALID_OFFSET);
          }
          let to = from;
          const bytes = Stream.fromAsyncIterable(content, () => "BrokenOff" as const).pipe(
            Stream.timeoutOrElse({ duration: STALLED, orElse: () => Stream.fail("BrokenOff" as const) }),
          );
          yield* files
            .write(hostId, part, from, bytes, (now) => {
              to = now;
            })
            .pipe(
              // The next request goes on from there.
              Effect.catchIf(
                (error) => error === "BrokenOff",
                () => Effect.void,
              ),
              Effect.ensuring(Effect.suspend(() => (to < size ? ask(store.written(id, to)) : Effect.void))),
            );
          if (to === size) {
            yield* files.replace(hostId, part, path);
            yield* ask(store.endUpload(id));
          }
          return to;
        }),
      ),
    getUpload: (id: string) =>
      run(Effect.map(find(id), ({ size, written }) => new Upload({ id, size, offset: written }))),
    remove: (id: string) => run(Effect.flatMap(find(id), forget)),
  });
  return new Server({
    path: `${requestsOf(PLUGIN)}/${UPLOADS}`,
    datastore,
    relativeLocation: true,
    // The app is where the server is.
    allowedOrigins: () => false,
    namingFunction: () => run(random.uuidV4()),
    // The library of the app says only what the file is called. Where it goes is in the address.
    onUploadCreate: (request) => Promise.resolve({ metadata: Object.fromEntries(new URL(request.url).searchParams) }),
    // The other request about it goes on, so whoever sends this one asks again how far it is.
    onResponseError: (_request, error) =>
      error === ERRORS.ERR_LOCK_TIMEOUT || error === ERRORS.ABORTED
        ? { status_code: 423, body: "Another request writes to it" }
        : undefined,
  });
});
