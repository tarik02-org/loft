import { SetupFailed } from "@loft/plugin/server/Setup";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ComputerStore } from "./ComputerStore.ts";
import { makeComputerHearing } from "./computerHearing.ts";
import type { ServerWord } from "./linkWords.ts";
import { newLink } from "./openComputers.ts";

const HASH = "ab".repeat(32);

it.effect("ends what waits for a daemon that Loft can't get, and sends that once it can", () =>
  Effect.gen(function* () {
    const said: Array<ServerWord> = [];
    const sent: Array<Uint8Array> = [];
    const ended: Array<string> = [];
    let isThere = false;
    const link = newLink({
      say: (word) => {
        said.push(word);
      },
      send: () => {},
      end: Effect.void,
      ports: undefined,
      reaches: false,
      traceless: undefined,
      home: undefined,
      vitals: undefined,
      daemon: {
        hash: HASH,
        ahead: Effect.void,
        bytes: Effect.suspend(() =>
          isThere ? Effect.succeed(new Uint8Array([1, 2, 3])) : new SetupFailed({ detail: "GitHub can't be reached." }),
        ),
      },
    });
    const events = (name: string) => ({
      data: () => {},
      log: () => {},
      end: (why: unknown) => {
        ended.push(`${name}: ${String(why)}`);
      },
    });
    link.channels.set(1, events("speaks already")).set(2, events("waits"));
    link.unheard.add(2);
    const { hear } = makeComputerHearing({ key: "a key" }, link, {
      door: { hasFirstFolder: () => Effect.succeed(true) },
      store: yield* ComputerStore,
      tell: Effect.void,
      renew: () => Effect.void,
      scope: yield* Effect.scope,
      sendFile: (bytes) => Effect.sync(() => void sent.push(bytes)),
    });

    yield* hear(JSON.stringify({ type: "need", sha256: HASH }));
    yield* Effect.succeed(ended).pipe(waitUntil("the end", (all) => all.length > 0));
    expect(ended).toEqual(["waits: GitHub can't be reached."]);
    expect(said).toEqual([{ type: "close", id: 2 }]);

    isThere = true;
    yield* Effect.fromNullishOr(link.owed).pipe(Effect.flatten);
    yield* Effect.succeed(sent).pipe(waitUntil("the daemon", (all) => all.length > 0));
    expect(said.at(-1)).toEqual({ type: "file", sha256: HASH, size: 3 });
  }).pipe(Effect.scoped, Effect.provide(Layer.mock(ComputerStore, {}))),
);
