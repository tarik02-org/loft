// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import type { Engine } from "@loft/engine/Engine";
import { begin, makeKept, settingsFor, until } from "@loft/engine/testing/kit";
import { BOAT } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as HttpClient from "effect/http/HttpClient";
import { expect, it } from "@effect/vitest";

import { ApiFailed, makeApi } from "../src/server/api.ts";
import type { Event, Message } from "../src/server/api.ts";
import { openSession } from "../src/server/OpenCodeSession.ts";
import type { Run } from "../src/server/run.ts";
import { migrateTables, MODEL_THERE } from "./host.ts";

const Tables = Layer.provideMerge(
  Layer.effectDiscard(migrateTables),
  Layer.merge(DatabaseTest, SecureRandom.layerWebCrypto),
);

const NOBODY = makeApi(
  HttpClient.make(() => Effect.die(new Error("Nobody is asked"))),
  0,
  "",
);

/** An OpenCode that leaves the first message in its inbox, as where that came in the moment in which a turn ended. */
const makeForgetful = () => {
  const inbox = new Set<string>();
  const history: Array<Message> = [];
  const given: Array<string> = [];
  const api = {
    ...NOBODY,
    create: () => Effect.succeed("there"),
    useModel: () => Effect.void,
    active: Effect.succeed(new Set<string>()),
    prompt: (_session: string, { id, text }: { readonly id: string; readonly text: string }) =>
      Effect.sync(() => {
        given.push(text);
        // The same one again changes nothing for as long as it is there.
        if (given.length === 1 || inbox.has(id)) {
          inbox.add(id);
          return;
        }
        history.push(
          { type: "user", id },
          {
            type: "assistant",
            id: "a",
            time: { created: 1, streamed: 2, completed: 3 },
            content: [{ type: "text", text }],
          },
          { type: "idle", id: "i", outcome: "succeeded" },
        );
      }),
    takeBack: (_session: string, id: string) =>
      Effect.suspend(() =>
        inbox.delete(id)
          ? Effect.void
          : Effect.fail(new ApiFailed({ operation: "take back", status: 404, cause: new Error("It is read") })),
      ),
    messagesSince: (_session: string, since: string | undefined) =>
      Effect.sync(() => history.slice(history.findIndex(({ id }) => id === since) + 1)),
  };
  const run: Run = {
    _tag: "Running",
    server: {
      place: { environment: BOAT, folder: "/account", program: null },
      folder: "/account",
      api,
      follow: () => Effect.void,
      lose: Effect.void,
    },
    directory: "/account/work/one",
    modelOf: () => ({ providerID: "standin", id: "opus" }),
    isPrepared: () => true,
    prepare: () => Effect.void,
    follow: () => Effect.void,
    change: Effect.void,
    answerLate: () => Effect.void,
    lose: Effect.void,
  };
  return { given, history, run };
};

it.live("gives a message again that OpenCode has left in its inbox, and tells of it once", () =>
  Effect.gen(function* () {
    const kept = makeKept();
    const { given, run } = makeForgetful();
    const services = yield* Effect.context<Layer.Success<typeof Tables>>();
    const engine: Pick<Engine, "open"> = {
      open: (options) =>
        openSession({
          ...options,
          keeperOf: () => Effect.succeed("boat"),
          openRun: () => Effect.succeed(run),
        }).pipe(Effect.provideContext(services)),
    };
    const { say } = yield* begin(engine, kept, { settings: settingsFor(MODEL_THERE) });
    yield* say("pears", "m1");
    expect(given).toEqual(["pears", "pears"]);
    expect(kept.events.filter(({ _tag }) => _tag !== "Opened")).toMatchObject([
      { _tag: "Taken", messageId: "m1" },
      { _tag: "Item", content: { _tag: "Assistant", text: "pears" } },
      { _tag: "Ended", state: "done" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Tables)),
);

it.live("says that the agent waits while OpenCode sums the conversation up", () =>
  Effect.gen(function* () {
    const kept = makeKept();
    const { history, run } = makeForgetful();
    const services = yield* Effect.context<Layer.Success<typeof Tables>>();
    const listening: Array<(event: Event) => void> = [];
    const tell = (type: string) => {
      for (const hear of listening) {
        hear({ type });
      }
    };
    const api = {
      ...run.server.api,
      prompt: (_session: string, { id }: { readonly id: string }) =>
        Effect.sync(() => void history.push({ type: "user", id })),
    };
    const engine: Pick<Engine, "open"> = {
      open: (options) =>
        openSession({
          ...options,
          keeperOf: () => Effect.succeed("boat"),
          openRun: ({ happened }) =>
            Effect.sync(() => {
              listening.push(happened);
              return { ...run, server: { ...run.server, api } };
            }),
        }).pipe(Effect.provideContext(services)),
    };
    const { submit, session } = yield* begin(engine, kept, { settings: settingsFor(MODEL_THERE) });
    const isWaiting = () => kept.lives.at(-1)?.isSummingUp === true;
    yield* submit("pears", "m1");
    yield* until("the message there", () => history.length > 0);
    history.push({ type: "compaction", id: "c", status: "running", summary: "" });
    tell("session.compaction.started");
    yield* until("the summary to be told of", isWaiting);
    history.splice(1, 1, { type: "compaction", id: "c", status: "completed", summary: "Pears." });
    tell("session.compaction.ended");
    yield* until("its end", () => !isWaiting());
    history.push({ type: "idle", id: "i", outcome: "succeeded" });
    tell("session.execution.succeeded");
    yield* session.settled;
    expect(kept.events).toContainEqual({ _tag: "Compacted", nativeId: "c", summary: "Pears." });
    expect(isWaiting()).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(Tables)),
);
