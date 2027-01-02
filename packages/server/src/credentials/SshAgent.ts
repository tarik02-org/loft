import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Digest from "effect/crypto/Digest";
import * as KeyFormat from "effect/crypto/KeyFormat";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Socket from "effect/socket/Socket";
import type { ParsedKey } from "ssh2";

import { bind, signingOf } from "./signing.ts";
import type { Bound, Signing } from "./signing.ts";
import { readKey } from "./sshKeys.ts";

export class AgentNotServed extends Schema.TaggedError<AgentNotServed>()("AgentNotServed", {
  message: Schema.String,
}) {}

// The protocol of `ssh-agent`, draft-ietf-sshm-ssh-agent: as much of it as signing takes. That of `ssh2` loses its place
// after a request it does not know, and OpenSSH begins with one.

/** More than any request of OpenSSH, which hashes what it signs. */
const LONGEST_REQUEST = 256 * 1024;

const FAILURE = 5;
const SUCCESS = 6;
const LIST_KEYS = 11;
const KEYS = 12;
const SIGN = 13;
const SIGNATURE = 14;
const EXTENSION = 27;
const SESSION_BIND = "session-bind@openssh.com";
const RSA_SHA256 = 2;
const RSA_SHA512 = 4;

const number = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
/** Bytes with their length before them. */
const field = (bytes: Uint8Array | string) => Buffer.concat([number(Buffer.byteLength(bytes)), Buffer.from(bytes)]);

/** A part of an ECDSA signature: without zeros before it, but for one that says it is not negative. */
const integer = (bytes: Buffer) => {
  const first = bytes.findIndex((byte) => byte !== 0);
  const value = bytes.subarray(first === -1 ? bytes.length : first);
  return field((value[0] ?? 0) > 0x7f ? Buffer.concat([Buffer.alloc(1), value]) : value);
};

const CURVES = {
  "ecdsa-sha2-nistp256": Signature.ecdsaP256,
  "ecdsa-sha2-nistp384": Signature.ecdsaP384,
  "ecdsa-sha2-nistp521": Signature.ecdsaP521,
} as const;

const rsa = (hash: Digest.Algorithm) => Signature.rsaPkcs1v15({ hash, modulusLength: 3072 });

/** Signs with a key as `ssh2` writes it, which has a form of its own for each kind. */
const signWith = Effect.fnUntraced(function* (algorithm: Signature.Algorithm, key: ParsedKey, data: Uint8Array) {
  const text = key.getPrivatePEM();
  const format = text.includes("BEGIN RSA PRIVATE KEY")
    ? KeyFormat.pkcs1
    : text.includes("BEGIN EC PRIVATE KEY")
      ? KeyFormat.sec1
      : KeyFormat.pkcs8;
  const signature = yield* Signature.Signature;
  return Buffer.from(
    yield* signature.sign(yield* KeyFormat.decodePrivate(KeyFormat.pem(format), algorithm, text), data),
  );
});

/** A signature as OpenSSH takes it, or none for a kind of key that is not used any more. */
const signatureOf = Effect.fnUntraced(function* (key: ParsedKey, data: Uint8Array, flags: number) {
  switch (key.type) {
    case "ssh-ed25519":
      return Buffer.concat([field(key.type), field(yield* signWith(Signature.ed25519, key, data))]);
    case "ssh-rsa": {
      const [name, hash] =
        (flags & RSA_SHA512) !== 0
          ? (["rsa-sha2-512", Digest.sha512] as const)
          : (flags & RSA_SHA256) !== 0
            ? (["rsa-sha2-256", Digest.sha256] as const)
            : (["ssh-rsa", Digest.sha1] as const);
      return Buffer.concat([field(name), field(yield* signWith(rsa(hash), key, data))]);
    }
    case "ecdsa-sha2-nistp256":
    case "ecdsa-sha2-nistp384":
    case "ecdsa-sha2-nistp521": {
      const both = yield* signWith(CURVES[key.type], key, data);
      const [r, s] = [both.subarray(0, both.length / 2), both.subarray(both.length / 2)];
      return Buffer.concat([field(key.type), field(Buffer.concat([integer(r), integer(s)]))]);
    }
    case "ssh-dss":
      return undefined;
  }
});

const reply = (type: number, ...parts: ReadonlyArray<Buffer>) => field(Buffer.concat([Buffer.from([type]), ...parts]));

/** A private key, with what whoever lends it calls it. */
export interface OfferedKey {
  readonly name: string;
  readonly key: Redacted.Redacted;
}
/** Those there are now. */
type OfferedKeys = Effect.Effect<ReadonlyArray<OfferedKey>>;
/** Decides about each signature, however long that takes. The program that asks waits for it. */
export type MaySign = (name: string, signing: Signing) => Effect.Effect<boolean>;

interface ServedKey {
  readonly name: string;
  readonly parsed: ParsedKey;
}

/** For what only signs in, such as Loft's own Git: nothing else is signed there. */
export const ONLY_SIGNING_IN: MaySign = (_name, { _tag }) => Effect.succeed(_tag === "SignIn");

/** What the agent says to a request: its type, and what comes with it. */
const answerTo = Effect.fnUntraced(function* (
  keys: ReadonlyArray<ServedKey>,
  request: Buffer,
  bound: Ref.Ref<ReadonlyArray<Bound>>,
  maySign: MaySign,
) {
  if (request[0] === EXTENSION) {
    const length = request.readUInt32BE(1);
    if (request.subarray(5, 5 + length).toString("utf8") !== SESSION_BIND) {
      return reply(FAILURE);
    }
    const next = bind(yield* Ref.get(bound), request.subarray(5 + length));
    if (next === undefined) {
      return reply(FAILURE);
    }
    yield* Ref.set(bound, next);
    return reply(SUCCESS);
  }
  if (request[0] === LIST_KEYS) {
    return reply(
      KEYS,
      number(keys.length),
      ...keys.flatMap(({ parsed }) => [field(parsed.getPublicSSH()), field(parsed.comment)]),
    );
  }
  if (request[0] === SIGN) {
    let position = 1;
    const next = () => {
      const from = position + 4;
      position = from + request.readUInt32BE(position);
      return request.subarray(from, position);
    };
    const [wanted, data] = [next(), next()];
    const key = keys.find(({ parsed }) => parsed.getPublicSSH().equals(wanted));
    const signing = signingOf(data, wanted, yield* Ref.get(bound));
    if (key === undefined || signing === undefined || !(yield* maySign(key.name, signing))) {
      return reply(FAILURE);
    }
    const signature = yield* signatureOf(key.parsed, data, request.readUInt32BE(position));
    return signature === undefined ? reply(FAILURE) : reply(SIGNATURE, field(signature));
  }
  return reply(FAILURE);
});

/** A request that makes no sense, which ends the connection. */
class Senseless extends Schema.TaggedError<Senseless>()("Senseless", {}) {}

/** The requests in what comes over a connection, each with its length before it. */
const requestsIn = <E>(chunks: Stream.Stream<Uint8Array, E>) =>
  chunks.pipe(
    Stream.mapAccumEffect(
      () => Buffer.alloc(0),
      Effect.fnUntraced(function* (before: Buffer, chunk: Uint8Array) {
        let received = Buffer.concat([before, chunk]);
        const requests: Array<Buffer> = [];
        while (received.length >= 4) {
          const length = received.readUInt32BE(0);
          if (length > LONGEST_REQUEST) {
            return yield* new Senseless();
          }
          if (received.length < 4 + length) {
            break;
          }
          requests.push(received.subarray(4, 4 + length));
          received = received.subarray(4 + length);
        }
        return [received, requests] as const;
      }),
    ),
  );

const PIPES = "//./pipe/";

/**
 * An SSH agent of the server's own at a socket, until the scope closes: whoever reaches the socket can have signed what
 * `maySign` lets them, and cannot get or change the keys. It is in this process, so no key outlives the server in an
 * agent left behind.
 */
export const serveAgent = Effect.fn("serveAgent")(function* (path: string, offered: OfferedKeys, maySign: MaySign) {
  const keys = Effect.map(offered, (all) =>
    all.flatMap(({ name, key }): ReadonlyArray<ServedKey> => {
      const parsed = readKey(Redacted.value(key));
      return parsed instanceof Error ? [] : [{ name, parsed }];
    }),
  );
  const talk = Effect.fnUntraced(
    function* (socket: Socket.Socket) {
      const pull = yield* Socket.readerBytes(socket);
      const { write } = yield* socket.writer;
      const bound = yield* Ref.make<ReadonlyArray<Bound>>([]);
      // Answers come in the order of the requests.
      yield* requestsIn(Stream.flattenIterable(Stream.fromEffectRepeat(pull))).pipe(
        Stream.runForEach((request) =>
          Effect.flatMap(keys, (all) => answerTo(all, request, bound, maySign)).pipe(
            Effect.flatMap((answer) => write(answer)),
          ),
        ),
      );
    },
    Effect.scoped,
    // It is over, or there is nothing more to say to it.
    Effect.catchTag(["SocketError", "Senseless", "CryptoError"], () => Effect.void),
    Effect.catchDefect((defect) => Effect.logWarning("An agent for SSH broke off", { error: defect })),
  );
  // `ssh` takes it with these slashes, and the system only with those of Windows.
  const at = path.startsWith(PIPES) ? path.replaceAll("/", "\\") : path;
  const server = yield* NodeSocketServer.make({ path: at }).pipe(
    Effect.catchTag(
      "SocketServerError",
      ({ reason: { cause } }) =>
        new AgentNotServed({ message: cause instanceof Error ? cause.message : "It is taken" }),
    ),
  );
  yield* Effect.forkScoped(server.run(talk));
}, Effect.provide(NodeCrypto.layerSignature));

/** A folder for such a socket, until the scope closes. */
export const makeAgentFolder = Effect.fn("makeAgentFolder")((fs: FileSystem.FileSystem) =>
  Effect.orDie(fs.makeTempDirectoryScoped({ prefix: "loft-" })),
);

/** What `ssh` needs to sign in with a key: where the agent listens, and the public key beside it, which says which one. */
export const agentIn = (folder: string) => {
  const publicKey = `${folder}/key.pub`;
  return {
    // Windows has them apart from all files, by names of their own. The folder has one that nobody else has.
    socket: process.platform === "win32" ? `${PIPES}${folder.split(/[\\/]/).at(-1)}` : `${folder}/agent.sock`,
    publicKey,
    // ssh takes it for a private key first, and refuses one that others can read.
    keep: (fs: FileSystem.FileSystem, key: string) => fs.writeFileString(publicKey, `${key}\n`, { mode: 0o600 }),
  };
};

/** What is kept of what a program complains of, in characters. */
const LAST_WORDS = 2000;

/** Runs `ssh` until it ends or nobody waits for it any more, and answers with what it complained of. */
export const runSsh = Effect.fn("runSsh")(
  function* (args: ReadonlyArray<string>, onLine: (line: string) => Effect.Effect<void>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    // Nothing is written to its input, which stays open: the far end takes the end of it for that of the connection.
    const child = yield* spawner.spawn(ChildProcess.make("ssh", args));
    const [, said] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText, Stream.splitLines, Stream.runForEach(onLine)),
        child.stderr.pipe(
          Stream.decodeText,
          Stream.runFold(
            () => "",
            (before, text) => (before + text).slice(-LAST_WORDS),
          ),
        ),
        Effect.exit(child.exitStatus),
      ],
      { concurrency: "unbounded" },
    );
    return said;
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", ({ message }) => Effect.succeed(message)),
);
