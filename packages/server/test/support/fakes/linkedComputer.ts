import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { ComputerLinks } from "../../../src/environments/ComputerLinks.ts";
import { ComputerStore } from "../../../src/environments/ComputerStore.ts";
import { framed, unframed } from "../../../src/environments/linkWords.ts";
import { makeComputerKey } from "./ownComputer.ts";
import type { ComputerKey } from "./ownComputer.ts";

const ORIGIN = "https://loft.example.com";

interface Word {
  readonly type: string;
  readonly [name: string]: unknown;
}

interface Calling {
  readonly own?: ComputerKey;
  /** What it says that it was called by. */
  readonly origin?: string;
  readonly address?: string;
  /** Another key, of which it has not heard that Loft has it. */
  readonly next?: ComputerKey;
  /** What else it says of itself first of all. */
  readonly hello?: object;
}

/** A computer that calls, without a network between: a test says each word of it. */
export const callingComputer = Effect.fnUntraced(function* (
  name: string,
  { own, origin = ORIGIN, address = "192.0.2.7", next, hello = {} }: Calling = {},
) {
  const { key, sign } = own ?? (yield* makeComputerKey);
  const toServer = yield* Queue.unbounded<string | Uint8Array>();
  const words = yield* Queue.unbounded<Word>();
  const heard: Array<string> = [];
  const channels = new Map<number, Uint8Array>();
  const write = (chunk: string | Uint8Array | Socket.CloseEvent) =>
    Effect.suspend(() => {
      if (typeof chunk === "string") {
        const word: Word = JSON.parse(chunk);
        heard.push(word.type);
        return Queue.offer(words, word);
      }
      const found = chunk instanceof Uint8Array ? unframed(chunk) : undefined;
      if (found !== undefined) {
        channels.set(found.id, Bytes.concat([channels.get(found.id) ?? new Uint8Array(), found.bytes]));
      }
      return Effect.void;
    });
  const socket = Socket.make({
    reader: Effect.succeed({
      pull: Effect.map(Queue.take(toServer), (one): [string | Uint8Array] => [one]),
      upgrade: () => Effect.void,
    }),
    writer: Effect.succeed({
      write,
      writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
    }),
  });
  const say = (word: Word) => Queue.offer(toServer, JSON.stringify(word));
  /** The next one of a kind. Those before it are passed over. */
  const take = (type: string) =>
    Queue.take(words).pipe(Effect.repeat({ until: (word) => word.type === type }), waitFor(`the word ${type}`));

  const call = yield* Effect.forkScoped(
    Effect.scoped(
      Effect.flatMap(ComputerLinks, (links) => links.serve({ origin: ORIGIN, pin: null, socket, address })),
    ),
  );
  const word = yield* take("hello");
  const asked = { server: String(word["server"]), challenge: String(word["challenge"]) };
  /** Another key, as both have signed it. */
  const telling = Effect.fnUntraced(function* (told: ComputerKey, former: ComputerKey["sign"]) {
    return {
      key: told.key,
      signature: yield* told.sign(origin, asked, { next: told.key }),
      former: yield* former(origin, asked, { next: told.key }),
    };
  });
  yield* say({
    type: "hello",
    protocol: 1,
    version: "0.0.0",
    system: "linux",
    arch: "x86_64",
    name,
    key,
    signature: yield* sign(origin, asked),
    ...(next === undefined ? {} : { next: yield* telling(next, sign) }),
    ...hello,
  });
  const got = (channel: number) => channels.get(channel) ?? new Uint8Array();
  return {
    key,
    say,
    /** Tells of its next key. `former` signs in the place of its own. */
    tellNext: (told: ComputerKey, former?: ComputerKey) =>
      Effect.flatMap(telling(told, former?.sign ?? sign), (all) => say({ type: "nextKey", ...all })),
    send: (channel: number, bytes: Uint8Array) => Queue.offer(toServer, framed(channel, bytes)),
    take,
    /** All words, by their kinds. */
    heard: () => heard,
    /** What has come in a channel. */
    got,
    gets: (channel: number, size: number) =>
      Effect.sync(() => got(channel).length).pipe(waitUntil(`${size} bytes`, (length) => length >= size)),
    hangUp: Fiber.interrupt(call),
    /** Loft has ended the call. */
    over: Fiber.await(call).pipe(waitFor("the end of the call")),
  };
});

/** One that was allowed before, and is let in. */
export const linkedComputer = Effect.fnUntraced(function* (name: string, hello: object = {}) {
  const own = yield* makeComputerKey;
  const { createEnvironment } = yield* Catalog;
  const environment = yield* createEnvironment({ name, target: { _tag: "Computer" }, zones: NO_ZONE });
  const known = { key: own.key, environmentId: environment.id, system: "linux", arch: "x86_64" };
  yield* (yield* ComputerStore).add(known);
  const computer = yield* callingComputer(name, { own, hello });
  yield* computer.take("welcome");
  return { ...computer, own, environment };
});
