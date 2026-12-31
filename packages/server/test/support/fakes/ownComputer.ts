import { waitFor } from "@loft/domain/testing/waiting";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import Undici from "@effect/platform-node/Undici";
import * as Bytes from "effect/Bytes";
import * as Signature from "effect/crypto/Signature";
import * as Base64 from "effect/encoding/Base64";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcess from "effect/process/ChildProcess";

import { FILE, framed, signedBytes, unframed } from "../../../src/environments/linkWords.ts";

interface Word {
  readonly type: string;
  readonly [name: string]: unknown;
}

/** The pair of keys by which Loft knows a computer. */
export const makeComputerKey = Effect.gen(function* () {
  const signature = yield* Signature.Signature;
  const { publicKey, privateKey } = yield* signature.generateKeyPair(Signature.ed25519);
  return {
    key: Base64.encode(yield* Signature.toBytes(publicKey)),
    /** `next` is the key that it tells of by that. */
    sign: (
      origin: string,
      asked: { readonly server: string; readonly challenge: string },
      { pin, next }: { readonly pin?: string | undefined; readonly next?: string } = {},
    ) => Effect.map(signature.sign(privateKey, signedBytes({ origin, pin }, asked, next)), Base64.encode),
  };
}).pipe(Effect.provide(NodeCrypto.layer));
export type ComputerKey = Effect.Success<typeof makeComputerKey>;

const anybody = new Undici.Agent({ connect: { rejectUnauthorized: false } });
// Bun's built-in Undici ignores the dispatcher and takes the TLS options directly.
const tls = { rejectUnauthorized: false };
export const toAnybody = (url: string) =>
  new Undici.WebSocket(url, { dispatcher: anybody, ...(typeof Bun !== "undefined" && { tls }) });
export const askAnybody = (url: string, headers = {}) => {
  const options = { headers, tls };
  return typeof Bun === "undefined"
    ? Undici.request(url, { headers, dispatcher: anybody }).then(({ body }) => body.text())
    : fetch(url, options).then((response) => response.text());
};

const NO_RULES = { folders: [], network: "off", sites: [] };

/** This one, as Loft Link says it. */
export const HERE = {
  system: process.platform === "darwin" ? "macos" : "linux",
  arch: process.arch === "arm64" ? "aarch64" : "x86_64",
};

interface CallOptions {
  readonly origin?: string;
  readonly protocol?: number;
  readonly state?: object;
  readonly invitation?: string;
  /** Calls over TLS, and says that this key has answered. Whichever it was, it goes on. */
  readonly pin?: string;
  /** The key that it has told of, and has not heard that Loft has it. */
  readonly next?: ComputerKey;
  /** What it says of its program. One that is too old says nothing of `updates`. */
  readonly runs?: { readonly version: string; readonly updates?: boolean; readonly notUpdated?: string };
}

/** Stands for somebody's computer with Loft Link: calls as that does, and runs the daemon that it gets without a sandbox. */
export const makeOwnComputer = Effect.fnUntraced(function* (host: string, name = "studio", own?: ComputerKey) {
  const { key, sign } = own ?? (yield* makeComputerKey);

  const calling = Effect.fnUntraced(
    function* ({ origin = `http://${host}`, protocol = 1, state = {}, invitation, pin, next, runs }: CallOptions) {
      const scope = yield* Effect.scope;
      const socket = yield* Socket.makeWebSocket(`${pin === undefined ? "ws" : "wss"}://${host}/api/link`);
      const { write } = yield* socket.writer;
      const words = yield* SubscriptionRef.make<ReadonlyArray<Word>>([]);
      const file = yield* Deferred.make<Uint8Array<ArrayBuffer>>();
      const isOver = yield* Deferred.make<void>();
      const parts: Array<Uint8Array> = [];
      let asked = { server: "", challenge: "" };
      /** As both keys have signed it. */
      const telling = Effect.fnUntraced(function* (told: ComputerKey, former: ComputerKey["sign"]) {
        return {
          key: told.key,
          signature: yield* told.sign(origin, asked, { pin, next: told.key }),
          former: yield* former(origin, asked, { pin, next: told.key }),
        };
      });
      let missing = 0;
      let isAskedFor = false;
      const programs = new Map<number, Queue.Queue<Uint8Array>>();
      const say = (word: object) => Effect.orDie(write(JSON.stringify(word)));

      const daemon = Effect.fnUntraced(function* (id: number, token: string, program: string) {
        const input = yield* Queue.unbounded<Uint8Array>();
        programs.set(id, input);
        if (!isAskedFor) {
          isAskedFor = true;
          yield* say({ type: "need", sha256: program });
        }
        const fs = yield* FileSystem.FileSystem;
        const path = `${yield* fs.makeTempDirectoryScoped()}/pi-env`;
        yield* fs.writeFile(path, yield* Deferred.await(file), { mode: 0o700 });
        const child = yield* ChildProcess.make(path, ["serve", "--token", token], { stdin: Stream.fromQueue(input) });
        yield* Stream.runForEach(child.stdout, (bytes) => write(framed(id, bytes)));
        yield* say({ type: "closed", id });
      }, Effect.scoped);

      const hear = Effect.fnUntraced(function* (word: Word) {
        switch (word.type) {
          case "hello": {
            asked = { server: String(word["server"]), challenge: String(word["challenge"]) };
            yield* say({
              type: "hello",
              protocol,
              version: "0.0.0",
              ...HERE,
              name,
              key,
              signature: yield* sign(origin, asked, { pin }),
              ...(next === undefined ? {} : { next: yield* telling(next, sign) }),
              ...(invitation === undefined ? {} : { invitation }),
              ...runs,
            });
            break;
          }
          case "welcome":
            yield* say({ type: "state", rules: NO_RULES, ...state });
            break;
          case "file":
            missing = Number(word["size"]);
            break;
          case "open":
            yield* daemon(Number(word["id"]), String(word["token"]), String(word["program"])).pipe(
              Effect.ignore,
              Effect.forkIn(scope, { startImmediately: true }),
            );
            break;
        }
        yield* SubscriptionRef.update(words, (all) => [...all, word]);
      });
      const take = Effect.fnUntraced(function* (chunk: string | Uint8Array) {
        if (typeof chunk === "string") {
          return yield* hear(JSON.parse(chunk));
        }
        const found = unframed(chunk);
        if (found?.id === FILE) {
          parts.push(found.bytes);
          missing -= found.bytes.length;
          if (missing === 0) {
            yield* Deferred.succeed(file, Bytes.concat(parts));
          }
        } else if (found !== undefined) {
          const input = programs.get(found.id);
          yield* input === undefined ? Effect.void : Queue.offer(input, found.bytes);
        }
      });
      yield* Effect.flatMap(socket.reader, ({ pull }) =>
        Effect.forever(Effect.flatMap(pull, (chunks) => Effect.forEach(chunks, take, { discard: true }))),
      ).pipe(
        // It ends by an error, whoever hangs up. So does a refused upgrade.
        Effect.ignore,
        Effect.andThen(Deferred.succeed(isOver, undefined)),
        Effect.forkIn(scope, { startImmediately: true }),
      );

      const wordWhere = (type: string, isRight: (word: Word) => boolean) =>
        SubscriptionRef.changes(words).pipe(
          Stream.map((all) => all.find((one) => one.type === type && isRight(one))),
          Stream.filter((word) => word !== undefined),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          waitFor(`the word ${type}`),
        );
      return {
        say,
        /** Tells of its next key. `former` signs in the place of its own. */
        tellNext: (told: ComputerKey, former?: ComputerKey) =>
          Effect.flatMap(Effect.orDie(telling(told, former?.sign ?? sign)), (all) => say({ type: "nextKey", ...all })),
        /** The first word of a kind, once it has come. */
        word: (type: string) => wordWhere(type, () => true),
        wordWhere,
        heard: () => SubscriptionRef.getUnsafe(words).map(({ type }) => type),
        /** The file that the server hands over, once all of it has come. */
        file: Deferred.await(file).pipe(waitFor("the whole file")),
        over: Deferred.await(isOver).pipe(waitFor("the end of the call")),
        hangUp: Effect.orDie(write(new Socket.CloseEvent())),
      };
    },
    Effect.provide([NodeServices.layer, Layer.succeed(Socket.WebSocketConstructor, toAnybody)]),
  );
  return {
    key,
    /** It goes on until the scope closes. */
    call: (options: CallOptions = {}) => calling(options),
  };
});
