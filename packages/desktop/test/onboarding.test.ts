import type { LocalServerState } from "@loft/domain/LocalServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { threadOf } from "@loft/domain/testing/threads";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import type * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { Server } from "../src/address.ts";
import { DESKTOP, HEEDS_DESKTOP, TELL } from "../src/channels.ts";
import { AppEvent } from "../src/electron/ElectronApp.ts";
import { WindowEvent } from "../src/electron/ElectronWindow.ts";
import type { Sender } from "../src/hearing.ts";
import { orderedServers, readKept } from "../src/Kept.ts";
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
  /** With which words it was taken off. */
  const removed: Array<string> = [];
  /** The key in the person's files, and the one that answers. */
  let key = { kept: "cGlu", answers: "cGlu" };
  const serve = (electron: Electron) => {
    electron.local.answers.set("status", () => [state]);
    electron.local.answers.set("install", () => {
      if (trouble !== undefined) {
        return [{ type: "problem", words: trouble }];
      }
      state = STATE;
      return [{ type: "step", step: "copying" }, { type: "step", step: "starting" }, state];
    });
    electron.local.answers.set("remove", (words) => {
      if (trouble !== undefined) {
        return [{ type: "problem", words: trouble }];
      }
      removed.push(words.join(" "));
      state = { ...STATE, state: "none", version: null, address: null };
      return [{ type: "done" }];
    });
    electron.local.answers.set("stop", () => {
      state = { ...STATE, state: "stopped", version: null };
      return [state];
    });
    electron.local.answers.set("start", () => {
      state = STATE;
      return [state];
    });
    electron.local.answers.set("sign-in", () => [{ type: "signIn", address: HERE, pin: key.kept, secret: "for once" }]);
    electron.pins.set(OVER_TLS, key.answers);
    electron.answers.set(`${OVER_TLS}/`, new Response('<meta name="loft-title-bar">'));
    electron.answers.set(`${OVER_TLS}/api/health`, Response.json({ status: "ready" }));
    electron.answers.set(`${OVER_TLS}/api/auth`, Response.json({ state: "new", passkeys: false }));
    electron.answers.set(`${OVER_TLS}/api/auth/sign-in/here`, new Response(null, { status: 204 }));
    electron.answers.set(`${HOME}/`, new Response('<meta name="loft-title-bar">'));
    electron.answers.set(`${HOME}/api/health`, Response.json({ status: "ready" }));
  };
  /** Starts the app, does something with it, and ends it. */
  const start = <A, E>(use: (electron: Electron) => Effect.Effect<A, E>, args: Array<string> = []) =>
    Effect.gen(function* () {
      const electron = makeElectron({ folder, args });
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
    removed,
    stops: () => {
      state = { ...STATE, state: "stopped", version: null };
    },
    /** Loft is there anew, with another key. Somebody else may answer in its place. */
    isMadeAnew: (electron: Electron, kept: string, answers = kept) => {
      key = { kept, answers };
      electron.pins.set(OVER_TLS, answers);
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
              expect.arrayContaining([
                'loft/local-step "copying"',
                'loft/local-step "starting"',
                'loft/local-step "signingIn"',
                'loft/local-step "ready"',
              ]),
            );
            expect(electron.osWindowsOpened()).toBe(1);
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
          electron.local.answers.set("remove", () => [{ type: "problem", words: "Service busy" }]);
          yield* electron.say(TELL, '{"_tag":"LocalAction","action":"remove"}', from(electron, `${OVER_TLS}/`));
          const { failed } = yield* look(electron);
          expect(failed).toMatchObject({ isRemoval: true, problem: { detail: "Service busy" } });
          electron.local.answers.set("remove", () => [{ type: "done" }]);
          yield* electron.say("forget", JSON.stringify(HERE), from(electron));
          expect(electron.local.asked).toContain("remove");
        }),
      );
      expect(yield* kept).toMatchObject({ servers: [], local: null, onboarding: null });
    }),
  ),
);

it.live(
  "reuses one window across picker, local install, and server switches, shows picker with several servers, and manages local while on a remote server",
  () =>
    on(
      Effect.gen(function* () {
        const { start, kept } = yield* makeComputer;
        // 1. Install local, then switch to HOME in the exact same OS window.
        yield* start((electron) =>
          Effect.gen(function* () {
            yield* electron.say("onboarding/where", '"here"', from(electron));
            expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
            expect(shown(electron)).toEqual([`${OVER_TLS}/`]);
            yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
            expect(shown(electron)).toEqual([PAGE]);
            expect(
              yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), from(electron)),
            ).toBe("null");
            expect(shown(electron)).toEqual([`${HOME}/`]);
            expect(electron.osWindowsOpened()).toBe(1);
          }),
        );

        // 2. Next launch with 2 saved servers opens the profile picker (HOME is last used, so HOME comes first — local is not forced #1).
        yield* start((electron) =>
          Effect.gen(function* () {
            expect(shown(electron)).toEqual([PAGE]);
            const initial = yield* look(electron);
            expect(orderedServers(initial).all).toEqual([HOME, HERE]);
            expect(initial.askOnLaunch).toBe(true);
            // Pin HERE above HOME, persist, and turn off askOnLaunch.
            expect(yield* electron.say("pin-servers", JSON.stringify([HERE]), from(electron))).toBe("null");
            expect(yield* electron.say("ask-on-launch", "false", from(electron))).toBe("null");
            expect(orderedServers(yield* look(electron)).pinned).toEqual([HERE]);
          }),
        );

        // 3. With askOnLaunch=false, next launch resumes HOME directly and lets the user stop, start, restart, and remove "This computer" while staying on HOME.
        yield* start((electron) =>
          Effect.gen(function* () {
            yield* arrives(electron, HOME);
            const remote = from(electron, `${HOME}/`);
            yield* electron.say(HEEDS_DESKTOP, "true", remote);
            const desktopNotes = () =>
              electron.noted
                .filter((line) => line.startsWith(`${DESKTOP} `))
                .map((line) => JSON.parse(line.slice(DESKTOP.length + 1)));
            expect(desktopNotes().at(-1)).toMatchObject({
              askOnLaunch: false,
              local: { isAvailable: true, state: "running", address: null, data: null },
            });
            expect(
              desktopNotes()
                .at(-1)
                .servers.map((s: { origin: string }) => s.origin),
            ).toEqual([HERE, HOME]);

            yield* electron.newWindow;
            yield* electron.say("ask-on-launch", "true", from(electron));
            expect(desktopNotes().at(-1).askOnLaunch).toBe(true);
            yield* electron.say("pin-servers", JSON.stringify([]), from(electron));
            expect(desktopNotes().at(-1).servers[0].isPinned).toBe(false);
            yield* electron.say("ask-on-launch", "false", from(electron));
            yield* electron.windows[1]?.window.close ?? Effect.void;

            // Refusing "Leave now?" keeps the current server open on switch/picker requests.
            electron.setMayLeave(false);
            yield* electron.say(TELL, '{"_tag":"OtherServer"}', remote);
            yield* electron.say(TELL, JSON.stringify({ _tag: "SwitchServer", server: HERE }), remote);
            expect(shown(electron)).toEqual([HOME]);
            electron.setMayLeave(true);

            // Refusing the shell's native confirmation prevents a remote server from uninstalling local Loft.
            electron.setConfirm(false);
            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"remove"}', remote);
            expect(electron.local.asked).not.toContain("remove");
            electron.setConfirm(true);

            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"stop"}', remote);
            expect(desktopNotes().at(-1).local.state).toBe("stopped");
            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"start"}', remote);
            expect(desktopNotes().at(-1).local.state).toBe("running");

            // Why something failed may name the person's folders, which are nothing for another server.
            electron.local.answers.set("start", () => [{ type: "problem", words: "Can't read /home/kim/loft" }]);
            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"start"}', remote);
            expect(desktopNotes().at(-1).local.problem).toBe(null);
            electron.local.answers.set("start", () => [STATE]);

            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"restart"}', remote);
            expect(electron.local.asked.slice(-3)).toEqual(["stop", "start", "status"]);
            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"remove"}', remote);
            // Still on HOME in the same single window, and local is now removed.
            expect(shown(electron)).toEqual([HOME]);
            expect(desktopNotes().at(-1).local.state).toBe("none");
            expect(electron.osWindowsOpened()).toBe(2);
          }),
        );

        expect(yield* kept).toMatchObject({ servers: [HOME], pinnedServers: [], local: null, askOnLaunch: false });
      }),
    ),
);

it.live(
  "switches in-window via SwitchServer and returns to picker in-window when removing local while signed into it",
  () =>
    on(
      Effect.gen(function* () {
        const { start } = yield* makeComputer;
        yield* start((electron) =>
          Effect.gen(function* () {
            yield* electron.say("onboarding/where", '"here"', from(electron));
            expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
            yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
            expect(
              yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), from(electron)),
            ).toBe("null");
            // Switch back to local directly via SwitchServer in the same window.
            yield* electron.say(
              TELL,
              JSON.stringify({ _tag: "SwitchServer", server: HERE }),
              from(electron, `${HOME}/`),
            );
            expect(shown(electron)).toEqual([`${OVER_TLS}/`]);
            // Removing local while signed into it transitions seamlessly to the picker in the same window.
            yield* electron.say(TELL, '{"_tag":"LocalAction","action":"remove"}', from(electron, `${OVER_TLS}/`));
            expect(shown(electron)).toEqual([PAGE]);
            expect(electron.osWindowsOpened()).toBe(1);
          }),
        );
      }),
    ),
);

const STOP = '{"_tag":"LocalAction","action":"stop"}';
const asked = (electron: Electron) => electron.noted.filter((what) => what.startsWith("confirm"));
/** Has the one on this computer say that so many agents are at work there. */
const hasAtWork = (electron: Electron, count: number) => {
  const threads = [
    ...Array.from({ length: count }, (_, at) => threadOf(`at-work-${at}`, { state: "running" })),
    threadOf("idle"),
  ];
  electron.answers.set(`${OVER_TLS}/api/rpc/`, (body) =>
    Response.json([{ _tag: "Exit", requestId: JSON.parse(body).id, exit: { _tag: "Success", value: threads } }]),
  );
};

it.live("leaves every window of the server on this computer as it is stopped there, and none of another one", () =>
  on(
    Effect.gen(function* () {
      const { start, kept } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* electron.say("onboarding/where", '"here"', from(electron));
          yield* electron.say("local/open", "null", from(electron));
          const here = from(electron, `${OVER_TLS}/`);
          yield* electron.newWindow;
          yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), from(electron));
          yield* electron.newWindow;
          yield* electron.say("connect", JSON.stringify({ server: HERE, isOpenWell: false }), from(electron));
          yield* electron.newWindow;
          yield* electron.say("ask-on-launch", "false", from(electron));
          expect(shown(electron)).toEqual([`${OVER_TLS}/`, `${HOME}/`, `${OVER_TLS}/`, PAGE]);

          // Something is not saved in one of them, and the person stays.
          electron.setMayLeave(false);
          yield* electron.say(TELL, STOP, here);
          expect(electron.local.asked).not.toContain("stop");
          expect(shown(electron)).toEqual([`${OVER_TLS}/`, `${HOME}/`, `${OVER_TLS}/`, PAGE]);
          electron.setMayLeave(true);

          hasAtWork(electron, 2);
          electron.setConfirm(false);
          yield* electron.say(TELL, STOP, here);
          expect(asked(electron)).toEqual(["confirm Stop Loft on this computer?"]);
          expect(electron.local.asked).not.toContain("stop");
          electron.setConfirm(true);

          yield* electron.say(TELL, STOP, here);
          expect(electron.local.asked).toContain("stop");
          expect(shown(electron)).toEqual([PAGE, `${HOME}/`, PAGE, PAGE]);
          expect(yield* look(electron)).toMatchObject({ isBringing: false, failed: null, localState: "stopped" });
          // It is not started again by itself.
          expect(electron.local.asked.slice(electron.local.asked.lastIndexOf("stop"))).not.toContain("install");
        }),
      );
      expect(yield* kept).toMatchObject({ askOnLaunch: false, local: HERE });
    }),
  ),
);

it.live("asks nobody before it stops or starts the server without agents at work, and says why that failed", () =>
  on(
    Effect.gen(function* () {
      const { start } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* electron.say("onboarding/where", '"here"', from(electron));
          yield* electron.say("local/open", "null", from(electron));
          hasAtWork(electron, 0);
          yield* electron.say(TELL, STOP, from(electron, `${OVER_TLS}/`));
          expect(asked(electron)).toEqual([]);
          expect(shown(electron)).toEqual([PAGE]);

          const isBegun = yield* Latch.make();
          const mayGoOn = yield* Latch.make();
          electron.local.before.set("start", Effect.andThen(isBegun.open, mayGoOn.await));
          const starting = yield* Effect.forkChild(electron.say("local/run", '"start"', from(electron)));
          yield* isBegun.await;
          const news = () => electron.noted.filter((what) => what.startsWith("loft/shown-changed")).length;
          const before = news();
          expect(yield* look(electron)).toMatchObject({ localState: "starting" });
          yield* mayGoOn.open;
          expect(yield* Fiber.join(starting)).toBe("null");
          yield* Effect.sync(news).pipe(waitUntil("word of its end", (now) => now > before));
          expect(yield* look(electron)).toMatchObject({ localState: "running", localProblem: null });
          electron.local.answers.set("stop", () => [{ type: "problem", words: "Loft is still finishing its work" }]);
          expect(yield* electron.say("local/run", '"stop"', from(electron))).toBe("null");
          expect(yield* look(electron)).toMatchObject({
            localState: "running",
            localProblem: "Loft is still finishing its work",
          });
          expect(yield* electron.say("local/run", '"restart"', { ...from(electron), contents: 0 })).toBe("refused");
        }),
      );
    }),
  ),
);

it.live("deletes the data of the server on this computer, after which that is as if it was never there", () =>
  on(
    Effect.gen(function* () {
      const { start, kept, breaks, removed } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* electron.say("onboarding/where", '"here"', from(electron));
          yield* electron.say("local/open", "null", from(electron));
          yield* electron.newWindow;
          hasAtWork(electron, 1);
          expect(JSON.parse(yield* electron.say("local/look", "null", from(electron)))).toEqual({
            data: "/home/kim/loft/data",
            agents: 1,
          });

          electron.setMayLeave(false);
          expect(yield* electron.say("local/delete", "null", from(electron))).toContain("Nothing was deleted");
          expect(electron.local.asked).not.toContain("remove");
          electron.setMayLeave(true);

          breaks("What is left is in /home/kim/loft/deleting");
          expect(yield* electron.say("local/delete", "null", from(electron))).toContain("/home/kim/loft/deleting");
          expect(yield* look(electron)).toMatchObject({
            local: HERE,
            localProblem: "What is left is in /home/kim/loft/deleting",
          });
          expect(electron.noted).not.toContain(`forgot ${partitionOf(HERE)}`);
          breaks(undefined);

          expect(yield* electron.say("local/delete", "null", from(electron))).toBe("null");
          expect(removed).toEqual(["remove --delete-data --json"]);
          expect(electron.noted).toContain(`forgot ${partitionOf(HERE)}`);
          expect(shown(electron)).toEqual([PAGE]);
          expect(yield* look(electron)).toMatchObject({
            servers: [],
            local: null,
            localProblem: null,
            onboarding: { step: "where", chosen: null },
          });
        }),
      );
      expect(yield* kept).toMatchObject({ servers: [], local: null, pins: [] });
    }),
  ),
);

it.live("forgets the server on this computer whose data was deleted at a terminal, but not while some is left", () =>
  on(
    Effect.gen(function* () {
      const { start, kept } = yield* makeComputer;
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${root}/.DS_Store`, "Finder's");
      yield* fs.makeDirectory(`${root}/.loft-deleting`);
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* electron.say("onboarding/where", '"here"', from(electron));
          yield* electron.say("local/open", "null", from(electron));
          yield* electron.newWindow;
          electron.local.answers.set("status", () => [
            { ...STATE, state: "none", version: null, address: null, data: `${root}/data` },
          ]);
          electron.local.answers.set("remove", () => [{ type: "problem", words: "Loft isn't installed" }]);
          expect(yield* electron.say("local/delete", "null", from(electron))).toContain("isn't installed");

          yield* fs.remove(`${root}/.loft-deleting`, { recursive: true });
          expect(yield* electron.say("local/delete", "null", from(electron))).toBe("null");
        }).pipe(Effect.orDie),
      );
      expect(yield* kept).toMatchObject({ servers: [], local: null });
    }),
  ),
);

const restarts = ({ noted }: Electron) => noted.filter((what) => what.startsWith("restart"));
const usesThisComputer = Effect.fnUntraced(function* (electron: Electron) {
  yield* electron.say("onboarding/where", '"here"', from(electron));
  return yield* electron.say("local/open", "null", from(electron));
});

it.live("begins anew for a Loft that was made anew while the app is open, and opens that one without a question", () =>
  on(
    Effect.gen(function* () {
      const { start, kept, isMadeAnew } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          expect(yield* usesThisComputer(electron)).toBe("null");
          yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
          yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), from(electron));
          isMadeAnew(electron, "bmV3");

          // Switching to it leads there as well as "Use this computer" does.
          yield* electron.say(TELL, JSON.stringify({ _tag: "SwitchServer", server: HERE }), from(electron, `${HOME}/`));
          expect(yield* look(electron)).toMatchObject({ isBringing: true });
          expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
          expect(restarts(electron)).toEqual(["restart loft://localhost:4400/"]);
          // A window of the one before could still write there.
          expect(electron.noted).not.toContain(`forgot ${partitionOf(HERE)}`);
          expect(electron.sent).toHaveLength(1);
        }),
      );

      yield* start(
        (electron) =>
          Effect.gen(function* () {
            yield* arrives(electron, `${OVER_TLS}/`);
            expect(electron.noted).toContain(`forgot ${partitionOf(HERE)}`);
            expect(electron.sent).toHaveLength(1);
            expect(restarts(electron)).toEqual([]);
          }),
        ["loft://localhost:4400/"],
      );
      expect(yield* kept).toMatchObject({ servers: [HERE, HOME], local: HERE, pins: [{ server: HERE, pin: "bmV3" }] });
    }),
  ),
);

it.live("says that it has to begin anew where somebody would not have that now", () =>
  on(
    Effect.gen(function* () {
      const { start, isMadeAnew } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          expect(yield* usesThisComputer(electron)).toBe("null");
          isMadeAnew(electron, "bmV3");
          yield* electron.happen(
            WindowEvent.Failed({ address: `${OVER_TLS}/threads/gone`, said: "ERR_CERT_AUTHORITY_INVALID" }),
          );
          expect(yield* look(electron)).toMatchObject({ isBringing: true, failed: null });
          const page = from(electron);
          yield* electron.newWindow;
          electron.setConfirm(false);
          expect(JSON.parse(yield* electron.say("local/open", "null", page))).toMatchObject({ reason: "local" });
          expect(shown(electron)).toEqual([PAGE, PAGE]);
          expect(restarts(electron)).toEqual([]);
          electron.setConfirm(true);
          expect(yield* electron.say("local/open", "null", page)).toBe("null");
          expect(restarts(electron)).toEqual(["restart loft://localhost:4400/"]);
        }),
      );
    }),
  ),
);

it.live("opens no Loft that was made anew while things of the one before are left, and tries again to clear them", () =>
  on(
    Effect.gen(function* () {
      const { start, stops, isMadeAnew } = yield* makeComputer;
      yield* start(usesThisComputer);
      stops();
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* arrives(electron, PAGE);
          electron.stuck.add(partitionOf(HERE));
          isMadeAnew(electron, "bmV3");
          for (const _ of [1, 2]) {
            expect(JSON.parse(yield* electron.say("local/open", "null", from(electron)))).toMatchObject({
              reason: "local",
            });
          }
          expect(electron.sent).toEqual([]);
          electron.stuck.clear();
          expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
          expect(electron.noted).toContain(`forgot ${partitionOf(HERE)}`);
        }),
      );
    }),
  ),
);

it.live("goes on without a new start where the key before has signed for the next one", () =>
  on(
    Effect.gen(function* () {
      const { start, kept, isMadeAnew } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          yield* usesThisComputer(electron);
          yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
          electron.signers.set("bmV3", "cGlu");
          isMadeAnew(electron, "bmV3");
          expect(yield* electron.say("local/open", "null", from(electron))).toBe("null");
          expect(shown(electron)).toEqual([`${OVER_TLS}/`]);
          expect(restarts(electron)).toEqual([]);
          expect(electron.noted).not.toContain(`forgot ${partitionOf(HERE)}`);
        }),
      );
      expect(yield* kept).toMatchObject({ pins: [{ server: HERE, pin: "bmV3" }] });
    }),
  ),
);

it.live("signs in only where the key from the person's own files answers, and not the one before", () =>
  on(
    Effect.gen(function* () {
      const { start, kept, isMadeAnew } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          expect(yield* usesThisComputer(electron)).toBe("null");
          yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
          for (const other of ["cGlu", "Zm9yZWlnbg"]) {
            isMadeAnew(electron, "bmV3", other);
            expect(JSON.parse(yield* electron.say("local/open", "null", from(electron)))).toMatchObject({
              reason: "local",
              detail: expect.stringContaining("Another program"),
            });
          }
          expect(electron.sent).toHaveLength(1);
          expect(restarts(electron)).toEqual([]);
        }),
      );
      // Else the one that is there later would not be known for another Loft.
      expect(yield* kept).toMatchObject({ pins: [{ server: HERE, pin: "cGlu" }] });
    }),
  ),
);

it.live("does not hijack navigation when Back cancels an in-flight local installation", () =>
  on(
    Effect.gen(function* () {
      const { start } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          const allowInstall = yield* Latch.make();
          electron.local.before.set("install", allowInstall.await);
          const pageSender = from(electron);
          yield* electron.say("onboarding/where", '"here"', pageSender);

          // Start installing in the background, then press Back (local/cancel) and connect to HOME instead.
          const openFiber = yield* Effect.forkChild(electron.say("local/open", "null", pageSender));
          yield* Effect.sync(() => electron.local.asked).pipe(
            waitUntil("install started", (all) => all.includes("install")),
          );
          expect(yield* electron.say("local/cancel", "null", pageSender)).toBe("null");
          expect(yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), pageSender)).toBe(
            "null",
          );
          expect(shown(electron)).toEqual([`${HOME}/`]);

          // Even when the background install finishes, it must NOT hijack the window away from HOME.
          yield* allowInstall.open;
          expect(yield* Fiber.join(openFiber)).toBe("null");
          expect(shown(electron)).toEqual([`${HOME}/`]);
          expect(electron.osWindowsOpened()).toBe(1);
        }),
      );
    }),
  ),
);

it.live("completes local setup in its picker beside a running remote app", () =>
  on(
    Effect.gen(function* () {
      const { start } = yield* makeComputer;
      yield* start((electron) =>
        Effect.gen(function* () {
          const ready = yield* Latch.make();
          electron.local.before.set("install", ready.await);
          const setup = yield* Effect.forkChild(electron.say("local/open", "null", from(electron)));
          yield* Effect.sync(() => electron.local.asked).pipe(
            waitUntil("install started", (all) => all.includes("install")),
          );
          yield* electron.newWindow;
          yield* electron.say("connect", JSON.stringify({ server: HOME, isOpenWell: false }), from(electron));
          expect(shown(electron)).toEqual([PAGE, `${HOME}/`]);
          yield* ready.open;
          yield* Fiber.join(setup);
          expect(shown(electron)).toEqual([`${OVER_TLS}/`, `${HOME}/`]);
          yield* electron.windows[0]?.window.close ?? Effect.void;
          expect(shown(electron)).toEqual([`${HOME}/`]);
          expect(electron.local.asked).not.toContain("stop");
        }),
      );
    }),
  ),
);
