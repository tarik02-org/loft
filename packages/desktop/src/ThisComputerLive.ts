import { ComputerRules } from "@loft/domain/Computer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import type { Server } from "./address.ts";
import type { ComputerSaved, ChosenRules } from "./contract.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import type { LinkAnswer } from "./linkAnswers.ts";
import { pinOf } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { LinkProgram } from "./LinkProgram.ts";
import { COMPUTER_PAGE, OWN } from "./pages.ts";
import { ThisComputer } from "./ThisComputer.ts";

interface Page {
  readonly window: OpenWindow;
  readonly server: Server;
  readonly word: string | null;
}

const encodeRules = Schema.encodeSync(Schema.fromJsonString(ComputerRules));
const SILENT = { type: "problem", words: "Loft Link isn't responding" } as const satisfies LinkAnswer;

/** Whether a connection has come to something. The service goes on by itself from there. */
const isSettled = (answer: LinkAnswer) => answer.type !== "state" || answer.link.state !== "away";

const firstOf = (answers: Stream.Stream<LinkAnswer>) =>
  Effect.map(
    Stream.runHead(answers),
    Option.getOrElse((): LinkAnswer => SILENT),
  );

const savedAs = (answer: LinkAnswer): ComputerSaved => {
  switch (answer.type) {
    case "wouldEnd":
      return { _tag: "WouldEnd", commands: answer.commands };
    case "open":
    case "problem":
      return { _tag: "Problem", words: answer.words };
    case "state":
      return answer.link.state === "pairing"
        ? { _tag: "Code", code: answer.link.code }
        : answer.link.state === "denied"
          ? { _tag: "Problem", words: "This computer was declined in Loft" }
          : { _tag: "Done" };
    case "none":
    case "done":
    case "given":
    case "chosen":
      return { _tag: "Done" };
  }
};

const ELSEWHERE = "This computer isn't connected to this Loft";

export const makeThisComputer = Effect.fn("makeThisComputer")(function* () {
  const program = yield* LinkProgram;
  const app = yield* ElectronApp;
  const windows = yield* ElectronWindow;
  const kept = yield* KeptStore;
  const page = yield* Ref.make(Option.none<Page>());
  const changes = yield* PubSub.unbounded<void>();
  // Two at once would each go by what was there before the other.
  const turn = yield* Semaphore.make(1);

  const ask = (args: ReadonlyArray<string>) => firstOf(program.ask(args));
  const now = ask(["status"]);

  const pageAt = (contents: number) =>
    Effect.map(
      Ref.get(page),
      Option.filter(({ window }) => window.contents === contents),
    );

  /** Asks for something, if the computer belongs to this server. */
  const askFor = (server: Server, args: ReadonlyArray<string>) =>
    turn.withPermit(
      Effect.flatMap(now, (answer) =>
        answer.type === "state" && answer.server === server
          ? ask(args)
          : Effect.succeed<LinkAnswer>({ type: "problem", words: ELSEWHERE }),
      ),
    );

  /** Does something from a window, which goes once that is done. */
  const act = (contents: number, doing: (shown: Page) => Effect.Effect<LinkAnswer>) =>
    turn.withPermit(
      Effect.gen(function* () {
        const shown = yield* pageAt(contents);
        if (Option.isNone(shown)) {
          return Option.none();
        }
        const saved = savedAs(yield* doing(shown.value));
        if (saved._tag === "Done") {
          yield* shown.value.window.close;
        }
        yield* PubSub.publish(changes, undefined);
        return Option.some(saved);
      }),
    );

  const changesInComputer = Stream.fromPubSub(changes);

  const toldTo: ThisComputer["Service"]["toldTo"] = Effect.fn("ThisComputer.toldTo")(function* (server) {
    if (!(yield* program.isThere)) {
      return undefined;
    }
    const answer = yield* now;
    switch (answer.type) {
      case "none":
        return { protocol: answer.protocol, belongs: "nowhere", key: null };
      case "state":
        return answer.server === server
          ? { protocol: answer.protocol, belongs: "here", key: answer.key }
          : { protocol: answer.protocol, belongs: "elsewhere", key: null };
      case "done":
      case "given":
      case "chosen":
      case "wouldEnd":
      case "open":
      case "problem":
        return undefined;
    }
  });

  const open = Effect.fn("ThisComputer.open")(function* (server: Server, word: string | null) {
    const before = yield* Ref.get(page);
    if (Option.isSome(before) && before.value.server === server) {
      yield* Ref.set(page, Option.some({ ...before.value, word: word ?? before.value.word }));
      yield* before.value.window.bringUp;
      return;
    }
    const window = yield* windows.open({
      partition: OWN,
      width: 680,
      height: 620,
      // Any narrower, and some of what is in it has the size that it has on a phone.
      minWidth: 640,
      minHeight: 400,
      isFrameless: true,
      preload: "pagePreload",
      mayGo: () => false,
      hear: ({ _tag }, own) =>
        _tag === "Closed"
          ? Ref.update(
              page,
              Option.filter((shown) => shown.window !== own),
            )
          : Effect.void,
    });
    yield* Ref.set(page, Option.some({ window, server, word }));
    if (Option.isSome(before)) {
      yield* before.value.window.close;
    }
    yield* window.load(COMPUTER_PAGE);
  });

  const shownTo = Effect.fn("ThisComputer.shownTo")(function* (contents: number) {
    const shown = yield* pageAt(contents);
    if (Option.isNone(shown)) {
      return Option.none();
    }
    const { server } = shown.value;
    const answer = yield* now;
    const isPinned = pinOf(yield* kept.now, server) !== undefined;
    const way = answer.type === "none" && !isPinned ? yield* ask(["way", server]) : undefined;
    return Option.some({
      server,
      openWay: way?.type === "open" ? way.words : null,
      problem: answer.type === "problem" ? answer.words : null,
      closes: !app.isWindows,
      home: yield* app.homeFolder,
      now:
        answer.type === "state"
          ? { server: answer.server, rules: answer.rules, tickets: answer.tickets, running: answer.running }
          : null,
    });
  });

  const give: ThisComputer["Service"]["give"] = Effect.fn("ThisComputer.give")(function* (server, path) {
    if (path === "") {
      return { _tag: "NotGiven", why: "It isn't on this computer" };
    }
    const answer = yield* askFor(server, ["give", path]);
    return answer.type === "given"
      ? { _tag: "Given", path: answer.path }
      : {
          _tag: "NotGiven",
          why:
            answer.type === "wouldEnd"
              ? "Agents can read it once their running commands on this computer have finished"
              : answer.type === "problem"
                ? answer.words
                : SILENT.words,
        };
  });

  const takeBack: ThisComputer["Service"]["takeBack"] = Effect.fn("ThisComputer.takeBack")(
    function* (server, path, mayEnd) {
      const answer = yield* askFor(server, ["take-back", path, ...(mayEnd ? ["--yes"] : [])]);
      return answer.type === "done"
        ? { _tag: "Taken" }
        : answer.type === "wouldEnd"
          ? { _tag: "WouldEnd", commands: answer.commands }
          : { _tag: "NotTaken", why: answer.type === "problem" ? answer.words : SILENT.words };
    },
  );

  const chooseFolder: ThisComputer["Service"]["chooseFolder"] = Effect.fn("ThisComputer.chooseFolder")(
    function* (contents) {
      const shown = yield* pageAt(contents);
      if (Option.isNone(shown)) {
        return Option.none();
      }
      const path = yield* shown.value.window.chooseFolder;
      if (path === null) {
        return Option.some({ _tag: "None" });
      }
      // It knows where a home folder has keys, and what can be no folder of agents.
      const answer = yield* ask(["chosen", path]);
      return Option.some(
        answer.type === "chosen"
          ? { _tag: "Chosen", folders: answer.folders }
          : { _tag: "Problem", words: answer.type === "problem" ? answer.words : SILENT.words },
      );
    },
  );

  const save = Effect.fn("ThisComputer.save")((contents: number, { rules, taken, mayEnd, anyway }: ChosenRules) =>
    act(contents, ({ server, word }) =>
      Effect.gen(function* () {
        const wanted = ["--rules", encodeRules(rules)];
        const answer = yield* now;
        if (answer.type === "state") {
          // That of another Loft is not changed from here, whatever the window has shown before.
          if (answer.server !== server) {
            return { type: "problem", words: `This computer is connected to ${answer.server}` };
          }
          const may = mayEnd ? ["--yes"] : [];
          // Loft may have taken some back meanwhile.
          for (const { path } of answer.tickets.filter((ticket) => taken.includes(ticket.path))) {
            const done = yield* ask(["take-back", path, ...may]);
            if (done.type !== "done") {
              return done;
            }
          }
          return yield* ask(["rules", ...wanted, ...may]);
        }
        const pin = pinOf(yield* kept.now, server);
        return answer.type === "none"
          ? yield* firstOf(
              program
                .ask([
                  "connect",
                  server,
                  ...wanted,
                  ...(word === null ? [] : ["--invitation", word]),
                  ...(pin === undefined ? [] : ["--pin", pin]),
                  ...(anyway ? ["--without-https"] : []),
                ])
                .pipe(Stream.filter(isSettled)),
            )
          : answer;
      }),
    ),
  );

  const remove = Effect.fn("ThisComputer.remove")((contents: number) => act(contents, () => ask(["remove"])));

  return ThisComputer.of({
    changes: changesInComputer,
    toldTo,
    open,
    shownTo,
    give,
    takeBack,
    chooseFolder,
    save,
    remove,
  });
});

export const ThisComputerLive = Layer.effect(ThisComputer, makeThisComputer());
