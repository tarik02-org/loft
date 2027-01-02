import { AuthStatus } from "@loft/domain/Auth";
import type { LocalServerAnswer } from "@loft/domain/LocalServer";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { readAddress } from "./address.ts";
import { ElectronSession } from "./electron/ElectronSession.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import { pinOf, withPin } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { LocalServer } from "./LocalServer.ts";
import { partitionOf } from "./partition.ts";
import { ServerProblem } from "./ServerProblem.ts";
import { ServerProgram } from "./ServerProgram.ts";
import { Servers } from "./Servers.ts";

const problem = (detail: string) => new ServerProblem({ reason: "local", detail });
const SILENT = problem("The program of Loft's server isn't responding");

/** With less left than this of a session, the person gets another one, so that none ends in the middle of their work. */
const LEFT_AT_LEAST = Duration.days(7);

export const makeLocalServer = Effect.fn("makeLocalServer")(function* () {
  const program = yield* ServerProgram;
  const session = yield* ElectronSession;
  const system = yield* ElectronShell;
  const servers = yield* Servers;
  const kept = yield* KeptStore;
  // Two at once would each install it.
  const turn = yield* Semaphore.make(1);
  const inTurn = <A, E, R>(doing: Effect.Effect<A, E, R>) => turn.withPermit(doing);

  /** The last that it answers, after what it says on the way. */
  const ask = Effect.fnUntraced(function* (
    args: ReadonlyArray<string>,
    say: (answer: Extract<LocalServerAnswer, { readonly type: "step" }>) => Effect.Effect<void> = () => Effect.void,
  ) {
    const last = yield* program.ask(args).pipe(
      Stream.tap((answer) => (answer.type === "step" ? say(answer) : Effect.void)),
      Stream.runLast,
    );
    const answer = yield* Effect.catchTag(Effect.fromOption(last), "NoSuchElementError", () => Effect.fail(SILENT));
    return answer.type === "problem" ? yield* problem(answer.words) : answer;
  });
  const state = ask(["status", "--json"]).pipe(
    Effect.filterOrFail(
      (answer) => answer.type === "state",
      () => SILENT,
    ),
  );

  /**
   * Has the cookies of its pages be those of a session, by what only the person's own programs get. Where the app has to
   * begin anew before it takes the key, that is left for then.
   */
  const signIn = Effect.fnUntraced(function* () {
    const answer = yield* ask(["sign-in"]);
    if (answer.type !== "signIn") {
      return yield* SILENT;
    }
    const address = readAddress(answer.address);
    if (address._tag !== "Server") {
      return yield* problem(`Loft is at an address that isn't one: ${answer.address}`);
    }
    const server = address.origin;
    const before = pinOf(yield* kept.now, server);
    if (before !== undefined && before !== answer.pin) {
      const unlike = yield* servers.check(server, false);
      if (unlike?.reason === "anotherKey") {
        // The key before has not signed for this one: it is another Loft, which begins with nothing of the one before.
        yield* Effect.ignore(session.forget(partitionOf(server)));
      }
    }
    // Whoever else may answer there now has not this key, which the program has read from the person's own files.
    yield* kept.change((now) => withPin(now, server, answer.pin));
    const wrong = yield* servers.check(server, false);
    if (wrong !== null) {
      return yield* wrong.reason === "anotherKey"
        ? problem(`Another program uses Loft's address, ${server}. Quit that program, then try again\n${wrong.detail}`)
        : new ServerProblem(wrong);
    }
    if (yield* servers.needsRestart(server)) {
      yield* kept.change((now) => ({ ...now, local: server }));
      return server;
    }
    const origin = yield* servers.prepare(server);
    const own = Layer.provide(
      FetchHttpClient.layer,
      Layer.sync(FetchHttpClient.Fetch, () => session.fetchIn(partitionOf(server))),
    );
    yield* Effect.gen(function* () {
      const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
      const status = yield* Effect.flatMap(
        http.get(`${origin}/api/auth`),
        HttpClientResponse.schemaBodyJson(AuthStatus),
      );
      const left = (status.until ?? 0) - (yield* Clock.currentTimeMillis);
      if (status.state === "signedIn" && left > Duration.toMillis(LEFT_AT_LEAST)) {
        return;
      }
      yield* HttpClientRequest.post(`${origin}/api/auth/sign-in/here`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ secret: answer.secret }),
        http.execute,
      );
    }).pipe(
      Effect.provide(own),
      // The cookies of the partition go along, and those that come are kept there.
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "include", redirect: "error" }),
      Effect.catchTag(["HttpClientError", "SchemaError"], ({ message }) =>
        Effect.fail(
          problem(`Couldn't sign you in to Loft on this computer. Quit the app and open it again\n${message}`),
        ),
      ),
    );
    yield* kept.change((now) => ({ ...now, local: server }));
    return server;
  });
  const status = Effect.option(state).pipe(Effect.map(Option.getOrNull));
  const isRunning = Effect.map(status, (now) => now?.state === "running");

  return LocalServer.of({
    isThere: program.isThere,
    status,
    isRunning,
    bring: Effect.fn("LocalServer.bring")(function* (say) {
      // It answers at once if it is there, and what is newer can come while the person works.
      if (!(yield* isRunning)) {
        const installed = yield* ask(["install", "--json"], ({ step }) => say(step));
        if (installed.type !== "state" || installed.state !== "running") {
          return yield* SILENT;
        }
      }
      yield* say("signingIn");
      return yield* signIn();
    }, inTurn),
    start: Effect.asVoid(inTurn(ask(["start", "--json"]))).pipe(Effect.withSpan("LocalServer.start")),
    stop: Effect.asVoid(inTurn(ask(["stop", "--json"]))).pipe(Effect.withSpan("LocalServer.stop")),
    restart: Effect.asVoid(inTurn(Effect.andThen(ask(["stop", "--json"]), ask(["start", "--json"])))).pipe(
      Effect.withSpan("LocalServer.restart"),
    ),
    update: ask(["install", "--json"]).pipe(
      Effect.tap((answer) =>
        answer.type === "state" && answer.problem !== null
          ? Effect.logWarning("Loft on this computer has a problem", { why: answer.problem })
          : Effect.void,
      ),
      Effect.catchTag("ServerProblem", ({ detail }) =>
        Effect.logWarning("Loft on this computer was not updated", { why: detail }),
      ),
      Effect.asVoid,
      inTurn,
      Effect.withSpan("LocalServer.update"),
    ),
    remove: Effect.asVoid(inTurn(ask(["remove", "--json"]))).pipe(Effect.withSpan("LocalServer.remove")),
    showLog: Effect.flatMap(state, ({ log }) => system.openFile(log)).pipe(Effect.ignore),
  });
});

export const LocalServerLive = Layer.effect(LocalServer, makeLocalServer());
