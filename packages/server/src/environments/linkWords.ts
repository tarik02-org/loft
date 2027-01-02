import { ComputerRules, ComputerTicket, LINK_PROTOCOL } from "@loft/domain/Computer";
import { wholeIn } from "@loft/domain/limits";
import { Vitals } from "@loft/domain/Vitals";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// What Loft and Loft Link say to each other over the WebSocket at `/api/link`. The other side is in `crates/cli/src/link/words.rs`,
// and `crates/cli/protocol` has an example of each word, which the tests of both read.

export const PROTOCOL = LINK_PROTOCOL;

/** The channel by which a file is handed over. The others are those of pi-envs and ports. */
export const FILE = 0;

// As wide as the numbers are on the other side, which hangs up at one that does not fit.
const MOST = 2 ** 32 - 1;
/** Of a pi-env or a port. */
const Channel = wholeIn({ min: FILE + 1, max: MOST });
const Bytes = wholeIn({ min: 0, max: MOST });
const Port = wholeIn({ min: 0, max: 65_535 });
const Size = wholeIn({ min: 1, max: Number.MAX_SAFE_INTEGER });
const Protocol = wholeIn({ min: 0, max: MOST });

/** What runs there now, for who asks at the computer. */
export const RunningWord = Schema.Struct({
  type: Schema.Literal("running"),
  commands: Schema.Array(Schema.Struct({ command: Schema.String, thread: Schema.String })),
});
export type RunningWord = typeof RunningWord.Type;

/** Of a port: this side has said all, and the other one may go on. After both have, the channel is over. */
const EndedWord = Schema.Struct({ type: Schema.Literal("ended"), id: Channel });
/** Of a port: so many bytes were handed on, and as many may be sent again. */
const TakenWord = Schema.Struct({ type: Schema.Literal("taken"), id: Channel, bytes: Bytes });

export const ServerWord = Schema.Union([
  /** The answer to a beat. */
  Schema.Struct({ type: Schema.Literal("beat") }),
  Schema.Struct({
    type: Schema.Literal("hello"),
    protocol: Protocol,
    server: Schema.String,
    /** To be signed. */
    challenge: Schema.String,
  }),
  /** Nobody has allowed this computer yet. */
  Schema.Struct({ type: Schema.Literal("pair") }),
  Schema.Struct({ type: Schema.Literal("welcome") }),
  /** Wants the computer to have another key. */
  Schema.Struct({ type: Schema.Literal("newKey") }),
  /** Loft knows the computer by this key now, and by the one before no more. */
  Schema.Struct({ type: Schema.Literal("keyTaken"), key: Schema.String }),
  /** The hash of the key by which this Loft answers TLS at the same port: the computer calls so from then on. */
  Schema.Struct({ type: Schema.Literal("pin"), pin: Schema.String }),
  Schema.Struct({ type: Schema.Literal("refused"), reason: Schema.Literals(["denied", "removed", "outdated"]) }),
  /** Wants a pi-env, whose bytes are in the channel `id`. `program` is the SHA-256 of the one to start. */
  Schema.Struct({
    type: Schema.Literal("open"),
    id: Channel,
    token: Schema.String,
    program: Schema.String,
    /** Not in the sandbox, but in one beside it, which only reads and has the tickets that wait too. */
    beside: Schema.optionalKey(Schema.Boolean),
  }),
  /** No conversation needs this ticket any more. */
  Schema.Struct({ type: Schema.Literal("giveBack"), path: Schema.String }),
  Schema.Struct({ type: Schema.Literal("close"), id: Channel }),
  /** Wants to reach what listens on this port there, among what agents run. */
  Schema.Struct({ type: Schema.Literal("port"), id: Channel, port: Port }),
  /** Wants to reach this host and port from there, as agents there may. It goes on as a `port` does. */
  Schema.Struct({ type: Schema.Literal("reach"), id: Channel, host: Schema.String, port: Port }),
  EndedWord,
  TakenWord,
  /** Wants to know how the computer does, and hears it in `measured`. */
  Schema.Struct({ type: Schema.Literal("measure") }),
  /** Somebody wants the computer to have this program, which is signed as `loft-program`. It asks for the file. */
  Schema.Struct({ type: Schema.Literal("update"), sha256: Schema.String, signature: Schema.String }),
  /** The file that was asked for comes next, in the channel for files. */
  Schema.Struct({ type: Schema.Literal("file"), sha256: Schema.String, size: Size }),
  /** Another server takes over: the computer calls once more, and keeps this connection until it is closed. */
  Schema.Struct({ type: Schema.Literal("another") }),
  Schema.Struct({ type: Schema.Literals(["pause", "resume", "stop", "remove"]) }),
  RunningWord,
]);
export type ServerWord = typeof ServerWord.Type;

/** By which key a computer is to be known from now on. Both keys have signed the same, with the next one in it. */
const NextKey = Schema.Struct({
  key: Schema.Uint8ArrayFromBase64,
  signature: Schema.Uint8ArrayFromBase64,
  /** By the key that Loft knows now. */
  former: Schema.Uint8ArrayFromBase64,
});
export type NextKey = typeof NextKey.Type;

export const Hello = Schema.Struct({
  type: Schema.Literal("hello"),
  protocol: Protocol,
  version: Schema.String,
  system: Schema.String,
  arch: Schema.String,
  name: Schema.String,
  key: Schema.Uint8ArrayFromBase64,
  signature: Schema.Uint8ArrayFromBase64,
  /** One that Loft was told of and has not said to have. */
  next: Schema.optionalKey(NextKey),
  /** The word in the command that a person ran. */
  invitation: Schema.optionalKey(Schema.String),
  /** Whether it can reach ports. One that cannot would only pass over the word. */
  ports: Schema.optionalKey(Schema.Boolean),
  /** Whether it can reach other hosts from there. */
  reaches: Schema.optionalKey(Schema.Boolean),
  /** What stands before a command that is to leave nothing, if there can be one. */
  traceless: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The home folder of its person. What runs in the sandbox has another one. */
  home: Schema.optionalKey(Schema.String),
  /** Whether it can say how the computer does. */
  vitals: Schema.optionalKey(Schema.Boolean),
  /** Whether it takes a newer program from Loft. One that says nothing of it knows no `update`. */
  updates: Schema.optionalKey(Schema.Boolean),
  /** Why the program that Loft sent did not come up. The one before runs again. */
  notUpdated: Schema.optionalKey(Schema.String),
});
export type Hello = typeof Hello.Type;

export const ProgramWord = Schema.Union([
  Hello,
  Schema.Struct({ type: Schema.Literal("beat") }),
  Schema.Struct({ type: Schema.Literal("nextKey"), ...NextKey.fields }),
  /** Why it did not take the program that Loft sent. */
  Schema.Struct({ type: Schema.Literal("notUpdated"), reason: Schema.String }),
  /** The file that was named is not there: a pi-env, or a newer program. */
  Schema.Struct({ type: Schema.Literal("need"), sha256: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("closed"),
    id: Channel,
    reason: Schema.optionalKey(Schema.Literals(["paused", "trouble", "nobody", "forbidden"])),
  }),
  /** The port that was asked for is reached. */
  Schema.Struct({ type: Schema.Literal("opened"), id: Channel }),
  EndedWord,
  TakenWord,
  Schema.Struct({ type: Schema.Literal("measured"), vitals: Vitals }),
  Schema.Struct({
    type: Schema.Literal("state"),
    /** Loft ends only a pause of its own. */
    paused: Schema.optionalKey(Schema.Literals(["here", "loft"])),
    trouble: Schema.optionalKey(Schema.String),
    rules: ComputerRules,
    tickets: Schema.optionalKey(Schema.Array(ComputerTicket)),
  }),
  /** The person at the computer has ended it, and the key is gone. */
  Schema.Struct({ type: Schema.Literal("removed") }),
]);
export type ProgramWord = typeof ProgramWord.Type;

interface Asked {
  readonly server: string;
  readonly challenge: string;
}

/**
 * With the address that was called, and the key that answered it if that was Loft's own: a server in between has no use for
 * it. `next` is the key that is told of by that, in Base64.
 */
export const signedBytes = (
  { origin, pin }: { readonly origin: string; readonly pin?: string | null | undefined },
  { server, challenge }: Asked,
  next?: string,
): Uint8Array =>
  new TextEncoder().encode(
    [`loft-link ${PROTOCOL}`, origin, ...(pin ? [pin] : []), server, challenge, ...(next ? [next] : [])].join("\n"),
  );

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Both sides work it out from the key that arrived. `key` is in Base64. */
export const codeOf = Effect.fnUntraced(function* (
  digest: Digest.Digest["Service"],
  key: string,
  { server, challenge }: Asked,
) {
  const text = new TextEncoder().encode(`loft-link code\n${key}\n${server}\n${challenge}`);
  const bytes = (yield* Effect.orDie(digest.digest(Digest.sha256, text))).subarray(0, 5);
  // Eight letters of five bits each, as Base32 has them.
  const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, "0")).join("");
  const letters = Array.from({ length: 8 }, (_, at) =>
    LETTERS.charAt(Number.parseInt(bits.slice(at * 5, at * 5 + 5), 2)),
  );
  return `${letters.slice(0, 4).join("")}-${letters.slice(4).join("")}`;
});

/** Bytes of a channel, with its number before them. */
export const framed = (id: number, bytes: Uint8Array): Uint8Array => {
  const all = new Uint8Array(4 + bytes.length);
  new DataView(all.buffer).setUint32(0, id);
  all.set(bytes, 4);
  return all;
};

export const unframed = (all: Uint8Array): { readonly id: number; readonly bytes: Uint8Array } | undefined =>
  all.length < 4
    ? undefined
    : { id: new DataView(all.buffer, all.byteOffset, all.byteLength).getUint32(0), bytes: all.subarray(4) };
