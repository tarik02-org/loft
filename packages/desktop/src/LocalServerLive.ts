import { AuthStatus } from "@loft/domain/Auth";
import type { LocalServerAnswer } from "@loft/domain/LocalServer";
import { isAtWork } from "@loft/domain/Thread";
import { ThreadRpcs } from "@loft/domain/ThreadRpcs";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

import { readAddress } from "./address.ts";
import type { Server } from "./address.ts";
import { ElectronSession } from "./electron/ElectronSession.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import { KeptStore } from "./KeptStore.ts";
import { LocalServer } from "./LocalServer.ts";
import type { LocalDoing } from "./LocalServer.ts";
import { partitionOf } from "./partition.ts";
import { ServerProblem } from "./ServerProblem.ts";
import { ServerProgram } from "./ServerProgram.ts";
import { Servers } from "./Servers.ts";

const problem = (detail: string) => new ServerProblem({ reason: "local", detail });
const SILENT = problem("The program of Loft's server isn't responding");

/** With less left than this of a session, the person gets another one, so that none ends in the middle of their work. */
const LEFT_AT_LEAST = Duration.days(7);

/** It is only for a word in a question, which nobody is to wait for. */
const COUNTS_WITHIN = Duration.seconds(3);

export const makeLocalServer = Effect.fn("makeLocalServer")(function* () {
  const program = yield* ServerProgram;
  const session = yield* ElectronSession;
  const system = yield* ElectronShell;
  const servers = yield* Servers;
  const kept = yield* KeptStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const doings = yield* Ref.make<LocalDoing>({ doing: null, problem: null });
  const changed = yield* PubSub.unbounded<void>();
  // Two at once would each install it.
  const turn = yield* Semaphore.make(1);
  const inTurn = <A, E, R>(doing: Effect.Effect<A, E, R>) => turn.withPermit(doing);

  const tell = Effect.asVoid(PubSub.publish(changed, undefined));
  /** Says what is done for as long as it is, and then why it was not. */
  const during =
    (doing: NonNullable<LocalDoing["doing"]>) =>
    <A, R>(action: Effect.Effect<A, ServerProblem, R>) =>
      Ref.set(doings, { doing, problem: null }).pipe(
        Effect.andThen(tell),
        Effect.andThen(action),
        Effect.asVoid,
        Effect.onExit((exit) =>
          Ref.update(doings, (now) =>
            now.doing === doing
              ? {
                  doing: null,
                  problem: Option.getOrNull(Option.map(Exit.findErrorOption(exit), ({ detail }) => detail)),
                }
              : now,
          ).pipe(Effect.andThen(tell)),
        ),
      );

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

  /** The cookies of the partition go along, and those that come are kept there. */
  const signedInAt = (server: Server) =>
    Layer.merge(
      Layer.provide(
        FetchHttpClient.layer,
        Layer.sync(FetchHttpClient.Fetch, () => session.fetchIn(partitionOf(server))),
      ),
      Layer.succeed(FetchHttpClient.RequestInit, { credentials: "include", redirect: "error" }),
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
    // Whoever else may answer there now has not this key, which the program has read from the person's own files.
    const wrong = yield* servers
      .take(server, answer.pin)
      .pipe(
        Effect.catchTag("NotForgotten", ({ cause }) =>
          Effect.fail(
            problem(
              `Couldn't clear what the app kept of the Loft before. Quit the app and open it again\n${String(cause)}`,
            ),
          ),
        ),
      );
    if (wrong !== null) {
      return yield* wrong.reason === "certificate"
        ? problem(`Another program uses Loft's address, ${server}. Quit that program, then try again\n${wrong.detail}`)
        : new ServerProblem(wrong);
    }
    if (yield* servers.needsRestart(server)) {
      yield* kept.change((now) => ({ ...now, local: server }));
      return server;
    }
    const origin = yield* servers.prepare(server);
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
      Effect.provide(signedInAt(server)),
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

  const isThere = program.isThere;

  const bring: LocalServer["Service"]["bring"] = Effect.fn("LocalServer.bring")(function* (say) {
    // It answers at once if it is there, and what is newer can come while the person works.
    if (!(yield* isRunning)) {
      const installed = yield* ask(["install", "--json"], ({ step }) => say(step));
      if (installed.type !== "state" || installed.state !== "running") {
        return yield* SILENT;
      }
    }
    yield* Ref.update(doings, (now) => ({ ...now, problem: null }));
    yield* tell;
    yield* say("signingIn");
    return yield* signIn();
  }, inTurn);

  const start = inTurn(ask(["start", "--json"])).pipe(during("starting"), Effect.withSpan("LocalServer.start"));

  const stop = inTurn(ask(["stop", "--json"])).pipe(during("stopping"), Effect.withSpan("LocalServer.stop"));

  const restart = inTurn(Effect.andThen(ask(["stop", "--json"]), ask(["start", "--json"]))).pipe(
    during("restarting"),
    Effect.withSpan("LocalServer.restart"),
  );

  const update = ask(["install", "--json"]).pipe(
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
  );

  /** Whether nothing of it is on this computer, as after `loft service remove --delete-data` at a terminal. */
  const isGone = state.pipe(
    Effect.flatMap(({ state: is, data }) =>
      is === "none"
        ? fs.readDirectory(path.dirname(data)).pipe(
            Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
            // Something else may lie there, such as what Finder leaves.
            Effect.map((files) => !files.some((name) => name === path.basename(data) || name.startsWith(".loft-"))),
          )
        : Effect.succeed(false),
    ),
    Effect.orElseSucceed(() => false),
  );
  const takeOff = (args: ReadonlyArray<string>) =>
    inTurn(
      ask(["remove", ...args, "--json"]).pipe(
        Effect.asVoid,
        Effect.catchTag("ServerProblem", (why) =>
          Effect.flatMap(isGone, (is) => (is ? Effect.void : Effect.fail(why))),
        ),
      ),
    );

  const remove = Effect.ensuring(takeOff([]), tell).pipe(Effect.withSpan("LocalServer.remove"));

  const deleteData = takeOff(["--delete-data"]).pipe(during("deleting"), Effect.withSpan("LocalServer.deleteData"));

  const agentsAtWork = Effect.gen(function* () {
    const { local: server } = yield* kept.now;
    if (server === null || !(yield* isRunning)) {
      return 0;
    }
    const origin = yield* servers.prepare(server);
    const http = Effect.map(
      HttpClient.HttpClient,
      HttpClient.mapRequest(HttpClientRequest.prependUrl(`${origin}/api/rpc`)),
    );
    const loft = yield* RpcClient.make(ThreadRpcs).pipe(
      Effect.provideServiceEffect(RpcClient.Protocol, Effect.flatMap(http, RpcClient.makeProtocolHttp)),
      Effect.provide([signedInAt(server), RpcSerialization.layerJson]),
    );
    return (yield* loft["threads.list"]()).filter(isAtWork).length;
  }).pipe(
    Effect.scoped,
    Effect.timeout(COUNTS_WITHIN),
    Effect.orElseSucceed(() => 0),
    Effect.withSpan("LocalServer.agentsAtWork"),
  );

  const now = Ref.get(doings);

  const changes = Stream.fromPubSub(changed);

  const showLog = Effect.flatMap(state, ({ log }) => system.openFile(log)).pipe(Effect.ignore);

  return LocalServer.of({
    isThere,
    status,
    isRunning,
    bring,
    start,
    stop,
    restart,
    update,
    remove,
    deleteData,
    now,
    changes,
    agentsAtWork,
    showLog,
  });
});

export const LocalServerLive = Layer.effect(LocalServer, makeLocalServer());
