import { fromPieces } from "@loft/domain/LivePiece";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { databaseNow } from "@loft/database/time";
import { findProgram } from "@loft/plugin-claude/testing/hasProgram";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { freePort } from "../localServer.ts";
import { scriptClient } from "./scriptClient.ts";

/** The server itself, and what starts it in the image. */
export type Program = "launcher" | "main";
const PASSWORD = "correct horse battery";
/** With what comes behind it, as a line may be read in two parts. */
const LINK = /#setup=(?<secret>[\w-]+)\s/;
const POSTGRES = process.env["LOFT_TEST_DATABASE_URL"] ?? "";
/**
 * So long a server may take until it is ready, in milliseconds. It has as much to read as Loft is large, and shares the
 * machine with all other tests. A test that starts one has this for each start, and what it does beside.
 */
export const LONGEST_START = 90_000;
/** So long it may take to end, which is less than the time of a hook: then it says what it was at, and not only the hook. */
const LONGEST_END = 45_000;

/** Processes of this machine: their IDs, their parents' and what they run. */
export const processes = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const list = yield* spawner.string(ChildProcess.make("ps", ["-axo", "pid=,ppid=,command="]));
  return list.split("\n").flatMap((line) => {
    const groups = /^\s*(?<pid>\d+)\s+(?<parent>\d+)\s+(?<command>.*)$/.exec(line)?.groups;
    return groups === undefined
      ? []
      : [{ pid: Number(groups["pid"]), parent: Number(groups["parent"]), command: groups["command"] ?? "" }];
  });
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** The server with these variables and no others. */
export const serverProcess = (env: Readonly<Record<string, string | undefined>>, program: Program = "main") => {
  const file = new URL(`../../../src/${program}.ts`, import.meta.url).pathname;
  return ChildProcess.make(process.execPath, ["--experimental-import-text", file], { env, extendEnv: false });
};

/** What the processes of one Loft share. */
interface Place {
  readonly dir: string;
  readonly variables: Readonly<Record<string, string>>;
  readonly program: Program;
  /** The database past the servers. */
  readonly outside: SqlClient.SqlClient;
  /** Of the session of the person who has signed in at one of them. */
  secret: string;
}

/** A server as people run it, in a process of its own that can be killed. All of it goes with the scope. */
export const makeSpawned = (more: Readonly<Record<string, string>> = {}, program: Program = "main") =>
  Effect.gen(function* () {
    const all = yield* Effect.scope;
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const outside = Context.get(yield* Layer.build(Layer.orDie(DatabaseTest)), SqlClient.SqlClient);
    const [row] = yield* outside<{ name: string }>`SELECT current_database() AS name`;
    const url = new URL(POSTGRES);
    url.pathname = `/${row?.name ?? ""}`;
    const place: Place = { dir, variables: { LOFT_DATABASE_URL: url.href, ...more }, program, outside, secret: "" };
    const besideWith = (others: Readonly<Record<string, string>>, home = dir): Effect.Effect<Process> =>
      Effect.suspend(() => makeProcess({ ...place, dir: home, variables: { ...place.variables, ...others } })).pipe(
        Scope.provide(all),
        Effect.provide(NodeServices.layer),
        Effect.orDie,
      );
    const beside: Effect.Effect<Process> = makeProcess(place).pipe(
      Scope.provide(all),
      Effect.provide(NodeServices.layer),
    );
    return Object.assign(yield* beside, {
      /** Another one with the same database, data and people, as while a new version takes the place of the one before. */
      beside,
      /** The same with variables and optionally a directory of its own, once somebody has signed in. */
      besideWith,
      /** Works on the database past the servers. */
      onDatabase: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(effect, SqlClient.SqlClient, outside),
    });
  }).pipe(Effect.provide(NodeServices.layer));
export type Spawned = Effect.Success<ReturnType<typeof makeSpawned>>;
export interface Process extends Effect.Success<ReturnType<typeof makeProcess>> {}

/** The process that is there, in a scope of its own. */
interface Running {
  readonly handle: ChildProcessSpawner.ChildProcessHandle;
  readonly scope: Scope.Closeable;
  /** Not yet as it starts, and not any more as it is told to stop. */
  readonly isReady: boolean;
}

const makeProcess = Effect.fnUntraced(function* (place: Place) {
  const { dir, variables, outside } = place;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const all = yield* Effect.scope;
  const port = yield* freePort;
  const origin = `http://127.0.0.1:${port}`;
  const configured = variables["LOFT_ORIGIN"];
  const publicUrl = new URL(configured ?? origin);
  const headers = () => ({
    cookie: `loft-${publicUrl.port || 80}=${place.secret}`,
    ...(configured === undefined ? {} : { "x-forwarded-host": publicUrl.host }),
  });
  let log = "";
  const loft = yield* scriptClient(origin, headers, () => Excerpt.end(log, 4000));
  let running: Running | undefined;

  /** For what the client would not send, as it is wrong. */
  const post = (path: string, body: object) =>
    Effect.promise(() =>
      fetch(`${origin}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers() },
        body: JSON.stringify(body),
      }),
    );
  /** What it says of itself; nothing if nobody answers. */
  const health = Effect.tryPromise(() =>
    fetch(`${origin}/api/health`).then((response) =>
      response.text().then((text) => ({ status: response.status, text })),
    ),
  ).pipe(Effect.orElseSucceed(() => undefined));
  /** What is told to who opens a thread, up to an event like this, which has to come. */
  const eventsOf = (threadId: Thread.ThreadId, isLast: (event: Thread.ThreadEvent) => boolean) =>
    loft["threads.events"]({ threadId, after: null }).pipe(
      fromPieces,
      Stream.takeUntil(isLast),
      Stream.runCollect,
      Effect.tap((events) => {
        const last = events.at(-1);
        return last !== undefined && isLast(last)
          ? Effect.void
          : Effect.die(new Error(`The events of ${threadId} ended before what was waited for`));
      }),
    );
  /** The one that runs. A zero in the place of its ID would mean all that runs with the tests. */
  const there = () => {
    if (running === undefined) {
      throw new Error("There is no server that runs");
    }
    return running;
  };
  const pid = () => Number(there().handle.pid);
  const over = Effect.fnUntraced(function* <A, E>({ scope }: Running, end: Effect.Effect<A, E>) {
    const exit = yield* Effect.timeoutOrElse(Effect.exit(end), {
      duration: LONGEST_END,
      orElse: () => Effect.die(new Error(`The server did not end: ${Excerpt.end(log, 4000)}`)),
    });
    running = undefined;
    yield* Scope.close(scope, Exit.void);
    return exit;
  });
  const signUp = Effect.gen(function* () {
    // The server may be ready before what it has said is read here.
    const secret = yield* Effect.sync(() => LINK.exec(log)?.groups?.["secret"]).pipe(
      waitUntil("the link that sets the password", (found) => found !== undefined),
    );
    const response = yield* post("/api/auth/setup", { secret, password: PASSWORD });
    if (!response.ok) {
      return yield* Effect.die(new Error(`Nobody was signed in: ${response.status}. ${Excerpt.end(log, 800)}`));
    }
    place.secret =
      /^loft-\d+=(?<secret>[^;]+)/.exec(response.headers.get("set-cookie") ?? "")?.groups?.["secret"] ?? "";
    return undefined;
  });

  return {
    pid,
    /** What it keeps beside the database is in `data` there. */
    dir,
    isRunning: () => running?.isReady === true,
    /** All that it has said so far. */
    log: () => log,
    /** Where it is, and what a page of the person says there. */
    host: `127.0.0.1:${port}`,
    headers,
    /** Asks as a script does. */
    loft,
    post,
    health,
    start: Effect.gen(function* () {
      const scope = yield* Scope.fork(all);
      // For the plugin, if a test adds it.
      const program = yield* Effect.option(findProgram);
      const env = {
        PATH: process.env["PATH"],
        HOME: dir,
        LOFT_DATA_DIR: `${dir}/data`,
        LOFT_PORT: String(port),
        LOFT_MODELS_DEV_URL: "off",
        ...(Option.isSome(program) ? { LOFT_CLAUDE_PROGRAM: program.value } : {}),
        ...variables,
      };
      const handle = yield* spawner.spawn(serverProcess(env, place.program)).pipe(Scope.provide(scope));
      running = { handle, scope, isReady: false };
      yield* handle.all.pipe(
        Stream.decodeText(),
        Stream.runForEach((text) =>
          Effect.sync(() => {
            log += text;
          }),
        ),
        Effect.ignore,
        Effect.forkIn(scope),
      );
      const gone = Effect.andThen(Effect.exit(handle.exitCode), Effect.fail("It ended before it was ready"));
      // With the end of what it has said, for a test whose time is over before that comes.
      yield* Effect.map(health, (now) => ({ isReady: now?.status === 200, said: Excerpt.end(log, 800) })).pipe(
        waitUntil("the server to be ready", ({ isReady }) => isReady),
        Effect.raceFirst(gone),
        // Files start it before their tests too, where nothing else has a limit.
        Effect.timeoutOrElse({ duration: LONGEST_START, orElse: () => Effect.fail("It is not ready") }),
        Effect.catch((why) => Effect.die(new Error(`The server did not start. ${why}: ${log}`))),
      );
      running = { handle, scope, isReady: true };
      yield* place.secret === "" ? signUp : Effect.void;
    }).pipe(Effect.provide(NodeServices.layer)),
    /** Without a word, as when the machine runs out of memory. `null` leaves the database untouched. */
    kill: Effect.fnUntraced(function* (left: string | null = "-1 second") {
      const { scope } = there();
      process.kill(pid(), "SIGKILL");
      running = undefined;
      yield* Scope.close(scope, Exit.void);
      if (left === null) {
        return;
      }
      // Another server has its threads once its leases have run out, for which nobody waits here for half a minute.
      const expire = Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.andThen(
          sql`UPDATE thread_leases SET expires_at = ${databaseNow} + ${left}::interval`,
          sql`DELETE FROM terminal_followers`,
        ),
      );
      yield* Effect.provideService(expire, SqlClient.SqlClient, outside);
    }),
    /** As who looks after it does, and waits until it is gone. Gives the code that it ended with. */
    stop: Effect.suspend(() => {
      const now = there();
      running = { ...now, isReady: false };
      process.kill(pid(), "SIGTERM");
      return Effect.flatten(over(now, now.handle.exitCode));
    }),
    /** Ends it, whatever it does, if there is one. */
    leave: Effect.suspend(() => (running === undefined ? Effect.void : over(running, running.handle.kill()))),
    /** All that a thread shows now, whole: who opens it gets what calls answered in brief. */
    items: Effect.fnUntraced(function* (threadId: Thread.ThreadId) {
      const events = yield* eventsOf(threadId, ({ _tag }) => _tag === "State");
      const shown = events.flatMap((event) =>
        event._tag === "Turns" ? event.turns.flatMap(({ items }) => items) : [],
      );
      const positions = shown.flatMap(({ position, isBrief }) => (isBrief === true ? [position] : []));
      const heads = positions.length === 0 ? [] : yield* loft["threads.heads"]({ threadId, positions });
      const whole = new Map(heads.map((head) => [head.position, head]));
      return shown.map((item): Thread.ItemHead => whole.get(item.position) ?? item);
    }),
    /** Waits until so much of an answer is shown that is still being written. */
    writes: (threadId: Thread.ThreadId, length: number) =>
      Effect.asVoid(
        eventsOf(threadId, (event) => event._tag === "Live" && (event.live.partial?.text.length ?? 0) >= length),
      ),
  };
});
