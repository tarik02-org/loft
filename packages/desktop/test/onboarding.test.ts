import type { LocalServerState } from "@loft/domain/LocalServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import type * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { Server } from "../src/address.ts";
import { TELL } from "../src/channels.ts";
import { AppEvent } from "../src/electron/ElectronApp.ts";
import type { Sender } from "../src/hearing.ts";
import { readKept } from "../src/Kept.ts";
import { partitionOf } from "../src/partition.ts";
import { shell } from "../src/shell.ts";
import { makeElectron } from "./standIns.ts";

const HERE = Server.make("http://localhost:4400");
/** Where its pages come from, as it is known by its key. */
const OVER_TLS = "https://localhost:4400";
const HOME = Server.make("https://loft.example.com");
const PAGE = "loft-shell://pages/";
const STATE: LocalServerState = {
  type: "state",
  state: "running",
  version: "1",
  address: HERE,
  log: "/home/kim/loft/log",
  data: "/home/kim/loft/data",
  problem: null,
};

type Electron = ReturnType<typeof makeElectron>;
const from = (electron: Electron, address = PAGE): Sender => ({
  contents: electron.windows.at(-1)?.window.contents ?? 0,
  origin: new URL(address).origin,
  address,
  isWholePage: true,
});
const look = (electron: Electron) =>
  Effect.map(electron.say("look", "null", from(electron)), (said) => JSON.parse(said));
const shown = ({ windows }: Electron) => windows.map(({ loaded }) => loaded.at(-1));
const arrives = (electron: Electron, address: string) =>
  Effect.sync(() => shown(electron)).pipe(waitUntil(address, (all) => all.length === 1 && all[0] === address));

/** A computer on which nothing is installed yet, with an app that brings a server along. */
const makeComputer = Effect.gen(function* () {
  const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  let state: LocalServerState = { ...STATE, state: "none", version: null, address: null };
  let trouble: string | undefined;
  const serve = (electron: Electron) => {
    electron.local.answers.set("status", () => [state]);
    electron.local.answers.set("install", () => {
      if (trouble !== undefined) {
        return [{ type: "problem", words: trouble }];
      }
      state = STATE;
      return [{ type: "step", step: "copying" }, { type: "step", step: "starting" }, state];
    });
    electron.local.answers.set("remove", () => {
      state = { ...STATE, state: "none", version: null, address: null };
      return [{ type: "done" }];
    });
    electron.local.answers.set("sign-in", () => [{ type: "signIn", address: HERE, pin: "cGlu", secret: "for once" }]);
    electron.answers.set(`${OVER_TLS}/api/health`, Response.json({ status: "ready" }));
    electron.answers.set(`${OVER_TLS}/api/auth`, Response.json({ state: "new", passkeys: false }));
    electron.answers.set(`${OVER_TLS}/api/auth/sign-in/here`, new Response(null, { status: 204 }));
  };
  /** Starts the app, does something with it, and ends it. */
  const start = <A, E>(use: (electron: Electron) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const electron = makeElectron({ folder });
      serve(electron);
      const isPrepared = yield* Latch.make();
      const program = yield* shell(Effect.asVoid(isPrepared.open)).pipe(
        Effect.scoped,
        Effect.provide(electron.layer),
        Effect.forkChild,
      );
      yield* isPrepared.await;
      yield* Effect.sync(() => shown(electron)).pipe(waitUntil("a window", ([page]) => page !== undefined));
      const used = yield* use(electron);
      yield* electron.tellApp(AppEvent.Ending());
      yield* Fiber.join(program);
      return used;
    });
  return {
    start,
    kept: Effect.map((yield* FileSystem.FileSystem).readFileString(`${folder}/shell.json`), readKept),
    breaks: (why: string | undefined) => {
      trouble = why;
    },
    stops: () => {
      state = { ...STATE, state: "stopped", version: null };
    },
  };
});
const on = <A, E>(test: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>) =>
  test.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live(
  "has Loft run on this computer, signs the person in without a password, and opens it by itself from then on",
  () =>
    on(
      Effect.gen(function* () {
        const { start, kept } = yield* makeComputer;
        yield* start((electron) =>
          Effect.gen(function* () {
            expect(yield* look(electron)).toMatchObject({ onboarding: { step: "where", chosen: null, nth: 1, of: 1 } });
            yield* electron.say("onboarding/where", '"here"', from(electron));
            expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
            expect(electron.noted).toEqual(
              expect.arrayContaining(['loft/local-step "copying"', 'loft/local-step "starting"']),
            );
            expect(shown(electron)).toEqual([`${OVER_TLS}/`]);
            // Whoever has another key at that port gets nothing.
            expect(electron.noted).toContain(`takes cGlu in ${partitionOf(HERE)}`);
            expect(electron.sent).toEqual([
              {
                partition: partitionOf(HERE),
                address: `${OVER_TLS}/api/auth/sign-in/here`,
                body: '{"secret":"for once"}',
              },
            ]);
          }),
        );
        expect(yield* kept).toMatchObject({ servers: [HERE], local: HERE, onboarding: { where: { _tag: "Done" } } });
        yield* start((electron) =>
          Effect.gen(function* () {
            yield* arrives(electron, OVER_TLS + "/");
            // What the app brings may be newer. Nobody waits for that.
            yield* Effect.sync(() => electron.local.asked).pipe(
              waitUntil("an update", (all) => all.includes("install")),
            );
          }),
        );
      }),
    ),
);

it.live("goes on after a new start where it was left, says what went wrong, and can go back to the question", () =>
  on(
    Effect.gen(function* () {
      const { start, breaks } = yield* makeComputer;
      breaks("Another program uses port 4400");
      const refused = yield* start((electron) =>
        Effect.andThen(
          electron.say("onboarding/where", '"here"', from(electron)),
          electron.say("local/open", "null", from(electron)),
        ),
      );
      expect(JSON.parse(refused)).toEqual({ reason: "local", detail: "Another program uses port 4400" });
      yield* start((electron) =>
        Effect.gen(function* () {
          expect(yield* look(electron)).toMatchObject({ servers: [], onboarding: { chosen: "here" } });
          yield* electron.say("onboarding/where", "null", from(electron));
          expect(yield* look(electron)).toMatchObject({ onboarding: { chosen: null } });
          breaks(undefined);
          expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
        }),
      );
    }),
  ),
);

it.live("asks nobody who has connected to a server, and is there again once that is removed", () =>
  on(
    Effect.gen(function* () {
      const { start } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* electron.say("onboarding/where", '"there"', from(electron));
          expect(yield* look(electron)).toMatchObject({ onboarding: { chosen: "there" } });
          electron.answers.set(`${HOME}/api/health`, Response.json({ status: "ready" }));
          yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), from(electron));
          yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${HOME}/`));
          expect(yield* look(electron)).toMatchObject({ servers: [HOME], onboarding: null });
          yield* electron.say("forget", JSON.stringify(HOME), from(electron));
          expect(yield* look(electron)).toMatchObject({ servers: [], onboarding: { chosen: null } });
          expect(electron.local.asked).toEqual([]);
        }),
      );
    }),
  ),
);

it.live("starts the one on this computer where that is stopped, and removes it with its server", () =>
  on(
    Effect.gen(function* () {
      const { start, kept, stops } = yield* makeComputer;
      yield* start((electron) => electron.say("local/open", "null", from(electron)));
      stops();
      yield* start((electron) =>
        Effect.gen(function* () {
          expect(yield* look(electron)).toMatchObject({ isBringing: true, local: HERE });
          expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
          yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
          yield* electron.say("forget", JSON.stringify(HERE), from(electron));
          expect(electron.local.asked).toContain("remove");
        }),
      );
      expect(yield* kept).toMatchObject({ servers: [], local: null, onboarding: null });
    }),
  ),
);
