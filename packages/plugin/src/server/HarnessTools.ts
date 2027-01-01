import type { Answered, Tool } from "@loft/engine/Tool";
import { ReadBuffer, serializeMessage, Server } from "@modelcontextprotocol/server";
import type { CallToolResult, Transport } from "@modelcontextprotocol/server";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Base64 from "effect/encoding/Base64";
import * as Stream from "effect/Stream";

import type { EnvironmentUnavailable, Environment } from "@loft/domain/Environment";
import * as Schedule from "effect/Schedule";

import { Environments } from "./Environments.ts";
import { inTime, makeNews } from "./toolsInTime.ts";

/** A number or a text, as JSON-RPC has it. */
export type RequestId = string | number;

const isSchema = Schema.is(
  Schema.StructWithRest(Schema.Struct({ type: Schema.Literal("object") }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
);

/** Not as an error: its model would read that as a line of JSON. Loft knows itself which calls failed. */
const resultOf = (
  { output: { text, images = [] }, isError }: Answered,
  fitting: (text: string) => string = (whole) => whole,
): CallToolResult => {
  const said = fitting(`${isError ? "The call failed.\n\n" : ""}${text}`);
  return {
    content: [
      // An answer without any part is none for it.
      ...(said === "" && images.length > 0
        ? []
        : [{ type: "text" as const, text: said === "" ? "(no output)" : said }]),
      ...images.map(({ mimeType, bytes }) => ({ type: "image" as const, mimeType, data: Base64.encode(bytes) })),
    ],
  };
};

const encoder = new TextEncoder();
const lateAnswer = (id: RequestId, answered: Answered): Uint8Array =>
  encoder.encode(serializeMessage({ jsonrpc: "2.0", id, result: { ...resultOf(answered) } }));

export interface HarnessTools {
  /** Whether the program takes in a list of tools in time, the first one that it asks for. */
  readonly listed: Effect.Effect<boolean>;
  /** Whether it has ever taken in one from this process: one that outlives Loft may still know an older one. */
  readonly hasListed: () => boolean;
  /** There are other tools now: has the program ask for them. No call is answered before it has them. */
  readonly change: Effect.Effect<void>;
  /** Answers once the program has all changes, and whether it took them in. */
  readonly current: Effect.Effect<boolean>;
  /** The answer to a request that an earlier process of Loft has heard. */
  readonly answerLate: (request: RequestId, answered: Answered) => Effect.Effect<void>;
}

interface ToolServerOptions {
  /** What a person calls the program. */
  readonly program: string;
  readonly tools: () => ReadonlyArray<Tool>;
  /** Interrupted once the program wants no answer any more. */
  readonly call: (request: RequestId, name: string, input: unknown) => Effect.Effect<Answered>;
  /** For a program that cuts what is longer: the text as its model gets it. */
  readonly fitting?: (text: string) => string;
  /** What the program wants to hear of each tool, in its own words. */
  readonly meta?: Readonly<Record<string, Schema.Json>>;
}

/** Loft's tools as programs know tools: a server of MCP in this process, which the program reaches by `say` and `hears`. */
export const makeToolServer = Effect.fnUntraced(function* ({
  program,
  tools,
  call,
  fitting,
  meta,
  say,
}: ToolServerOptions & { readonly say: (bytes: Uint8Array) => Effect.Effect<void> }) {
  const run = Effect.runPromiseWith(yield* Effect.context());
  const server = new Server({ name: "loft", version: "1" }, { capabilities: { tools: { listChanged: true } } });
  const isListed = Deferred.makeUnsafe<void>();
  // BOUNDARY: A missed notice leaves the waiter to time out; the next tools/list still reads the current tools.
  const news = makeNews(program, Effect.ignore(Effect.tryPromise(() => server.sendToolListChanged())));
  /** The lists that it has asked for, and what to say once it has them. */
  const listing = new Map<RequestId, () => void>();
  server.setRequestHandler("tools/list", (_request, { mcpReq }) => {
    listing.set(mcpReq.id, news.given());
    return {
      tools: tools().map(({ name, description, parameters, readOnly }) => {
        const listed = {
          name,
          description,
          inputSchema: isSchema(parameters) ? parameters : { type: "object" as const },
          annotations: { readOnlyHint: readOnly },
        };
        return meta === undefined ? listed : Object.assign(listed, { _meta: meta });
      }),
    };
  });
  server.setRequestHandler("tools/call", ({ params: { name, arguments: input = {} } }, { mcpReq }) =>
    run(
      call(mcpReq.id, name, input).pipe(
        // The next step begins with this answer, and has to know what the call has brought.
        Effect.tap(() => news.current),
        Effect.map((answered) => resultOf(answered, fitting)),
      ),
      { signal: mcpReq.signal },
    ),
  );

  /** It reads one thing after another, so it has taken in a list once it answers a word that comes behind it. */
  const isRead = (has: () => void) =>
    Effect.tryPromise(() => server.ping()).pipe(
      Effect.map(() => {
        has();
        Deferred.doneUnsafe(isListed, Effect.void);
      }),
      Effect.ignore,
    );
  const transport: Transport = {
    start: () => Promise.resolve(),
    send: (message) =>
      run(
        Effect.map(say(encoder.encode(serializeMessage(message))), () => {
          const has = "result" in message ? listing.get(message.id) : undefined;
          if (has !== undefined && "result" in message) {
            listing.delete(message.id);
            void run(isRead(has));
          }
        }),
      ),
    close: () => Promise.resolve(),
  };
  yield* Effect.promise(() => server.connect(transport));
  let [lines, decoder] = [new ReadBuffer(), new TextDecoder()];
  const heard = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  yield* Stream.fromQueue(heard).pipe(
    Stream.runForEach((bytes) =>
      Effect.try(() => {
        lines.append(decoder.decode(bytes, { stream: true }));
        for (let message = lines.readMessage(); message !== null; message = lines.readMessage()) {
          transport.onmessage?.(message);
        }
      }).pipe(Effect.ignore({ log: "Warn", message: "A line of a program to Loft's tools came in part" })),
    ),
    Effect.forkScoped,
  );
  return {
    /** What the program says to it. */
    hears: (bytes: Uint8Array): void => {
      Queue.offerUnsafe(heard, bytes);
    },
    hasListed: () => Deferred.isDoneUnsafe(isListed),
    listed: Effect.suspend(() =>
      Deferred.isDoneUnsafe(isListed) ? Effect.succeed(true) : inTime(program, Deferred.await(isListed)),
    ),
    change: news.change,
    current: news.current,
    /** The pipes were lost and are there again: what had come of a line is of no use. */
    anew: (): void => {
      [lines, decoder] = [new ReadBuffer(), new TextDecoder()];
    },
  };
});

/** The variable that has the folder, where a program starts the same server of tools for all of its sessions. */
export const FOLDER = "LOFT_TOOLS";

/** Both ends make them, maybe at the same moment: whoever comes second finds that they are there. */
const PIPES = String.raw`umask 077
for one in "$1/in" "$1/out"; do [ -p "$one" ] || mkfifo "$one" || [ -p "$one" ] || exit 1; done`;

/**
 * What the program starts as a server of tools. It holds both pipes open at both of their ends, so that neither side notices
 * when Loft is away: a call waits then. Without a folder it is that of the variable `FOLDER`, for a program that starts the
 * same one for all of its sessions. Both ends go with the program: one that still read would take the first word that is for
 * the next program, which then waits for its tools for ever.
 */
export const toolsThere = (directory?: string): readonly [string, ...ReadonlyArray<string>] => [
  "/bin/sh",
  "-c",
  String.raw`set -- "${"$"}{1:-$${FOLDER}}"
${PIPES}
exec 3<> "$1/in" 4<> "$1/out" 5<&0
cat <&3 & reader=$!
cat <&5 >&4 & writer=$!
trap 'kill "$reader" "$writer" 2>/dev/null' EXIT
trap exit HUP INT TERM
wait "$writer"`,
  "sh",
  ...(directory === undefined ? [] : [directory]),
];

/** The other ends of the same pipes, as a program that Loft talks with. It says when they are there. */
const toolsHere = (directory: string): ReadonlyArray<string> => [
  "sh",
  "-c",
  String.raw`${PIPES}
exec 3<> "$1/in" 4<> "$1/out"
cat <&4 &
exec cat >&3`,
  "sh",
  directory,
];

const AGAIN = Schedule.spaced("2 seconds");

/**
 * Loft's tools for a program on a host, which starts `toolsThere` for them in the same folder. Answers once that can find
 * them. They stay until the scope closes, also over a cut: what is to be said waits until the host is there again.
 */
export const makeHarnessTools = Effect.fn("makeHarnessTools")(function* ({
  environment,
  directory,
  ...options
}: ToolServerOptions & {
  readonly environment: Environment;
  /** One for each session, on the host. */
  readonly directory: string;
}): Effect.fn.Return<HarnessTools, EnvironmentUnavailable, Environments | Scope.Scope> {
  const { open } = yield* Environments;
  const toSay = yield* Queue.unbounded<Uint8Array>();
  const say = (bytes: Uint8Array) => Effect.asVoid(Queue.offer(toSay, bytes));
  const server = yield* makeToolServer({ ...options, say });
  const isThere = yield* Deferred.make<void, EnvironmentUnavailable>();
  yield* Effect.gen(function* () {
    server.anew();
    const pipes = yield* open(environment, { argv: toolsHere(directory) }, { stdout: server.hears, stderr: () => {} });
    // What was cut off in the middle of a line ends here.
    yield* pipes.write(encoder.encode("\n"));
    yield* Deferred.succeed(isThere, undefined);
    yield* Effect.raceFirst(
      pipes.exited,
      Effect.forever(Effect.flatMap(Queue.take(toSay), (bytes) => pipes.write(bytes))),
    );
  }).pipe(
    Effect.scoped,
    // Only the first time is somebody there who hears it.
    Effect.tapError((error) => Deferred.fail(isThere, error)),
    Effect.ignore,
    Effect.repeat(AGAIN),
    Effect.forkScoped,
  );
  yield* Deferred.await(isThere);
  return {
    listed: server.listed,
    hasListed: server.hasListed,
    change: server.change,
    current: server.current,
    answerLate: (request, answered) => say(lateAnswer(request, answered)),
  };
});
