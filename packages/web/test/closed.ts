import { openApp } from "./app.ts";
import type { StandInServer } from "./standInServer.ts";

import { Topic } from "@loft/domain/Change";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { vi } from "vite-plus/test";

import { keptHere } from "../src/connection/keptHere.ts";

// The app as a phone has it: closed at any time, and opened again where there is no connection.

// A made page has none.
Object.assign(globalThis, { indexedDB: new IDBFactory(), IDBKeyRange });

const kept = <A, E>(use: (store: KeyValueStore.KeyValueStore) => Effect.Effect<A, E>) =>
  Effect.flatMap(KeyValueStore.KeyValueStore, use).pipe(Effect.provide(keptHere), Effect.orDie);
/** Of how many threads something is kept, by the keys that there are. */
export const threadsIn = (all: ReadonlyArray<string>) => all.filter((key) => key.startsWith("about/threads")).length;
/** All that this device has, as one text. */
export const allKept = () =>
  Effect.runPromise(
    kept((store) => Effect.flatMap(store.keys, (keys) => Effect.forEach(keys, store.get))).pipe(
      Effect.map((values) => values.join("\n")),
    ),
  );
/** Waits until this device has something, or nothing. */
export const keptAs = (what: string, isSo: (all: ReadonlyArray<string>) => boolean) =>
  Effect.runPromise(waitUntil(what, isSo)(kept(({ keys }) => keys)));

/** The server says what may have changed to whoever connects, as nobody knows what they missed. */
export const tellAll = (server: StandInServer) => {
  server.answer("changes.watch", () => [[...Topic.literals]]);
};

/**
 * Puts all that there is into a storage of its own, for the next page alone. Those from before go on as other tabs do,
 * and may write what they had left to write at any moment: from now on that goes to where nobody looks.
 */
export const partFromOthers = () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const all = yield* kept((store) =>
        Effect.flatMap(store.keys, (keys) =>
          Effect.forEach(keys, (key) => Effect.map(store.get(key), (value) => [key, value ?? ""] as const)),
        ),
      );
      Object.assign(globalThis, { indexedDB: new IDBFactory() });
      yield* kept((store) => Effect.forEach(all, ([key, value]) => store.set(key, value), { discard: true }));
    }),
  );

/** Waits until something that this device has says this. */
export const keptSaying = (text: string) =>
  Effect.runPromise(waitUntil(`${text} on this device`, (all: string) => all.includes(text))(Effect.promise(allKept)));

/** Opens the app anew. The one from before goes on, as in another tab. */
export const openAgain = (names: ReadonlyArray<string>, prepare: (server: StandInServer) => void) => {
  document.querySelector("#root")?.remove();
  // That one goes along with the address, and would begin a thread at the first one.
  window.history.replaceState(null, "", "/threads");
  vi.resetModules();
  return openApp(names, (server) => {
    tellAll(server);
    prepare(server);
  });
};
/** The same without a connection. */
export const openAway = (names: ReadonlyArray<string>) =>
  openAgain(names, (server) => {
    server.isAway = true;
  });

export const leave = () => window.dispatchEvent(new Event("pagehide"));
