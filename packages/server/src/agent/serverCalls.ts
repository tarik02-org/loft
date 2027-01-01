import { categoryOf } from "@loft/domain/Category";
import type { CallId } from "@loft/domain/CallId";
import { isOfProject } from "@loft/domain/Credential";
import type { Environment } from "@loft/domain/Environment";
import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import type * as Thread from "@loft/domain/Thread";
import { isOffText } from "@loft/domain/TurnedOff";
import * as Tool from "@loft/engine/Tool";
import type { McpAnswered, McpConnection, McpOutcome, McpWaiting } from "@loft/mcp/McpConnection";
import type { JsonObject, McpToolResult } from "@loft/mcp/McpContent";
import type { McpError, McpSignInNeeded } from "@loft/mcp/McpError";
import * as Duration from "effect/Duration";
import { answererOf } from "@loft/domain/Request";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { Requests } from "../access/Requests.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { makeOfProject } from "../credentials/offered.ts";
import { isWholeComputer } from "../environments/isWholeComputer.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { McpServers } from "../mcp/McpServers.ts";
import { settingsUrl } from "../mcp/McpSignIns.ts";
import { McpTools } from "../mcp/McpTools.ts";
import type { Offered } from "../mcp/offer.ts";
import { openMcp } from "../mcp/open.ts";
import { problemOf } from "../mcp/problem.ts";
import { toolOutputOf } from "../mcp/result.ts";
import { SentCalls } from "../mcp/SentCalls.ts";
import type { SentCallId } from "../mcp/SentCalls.ts";
import type { ThreadServer } from "../mcp/ThreadServerStore.ts";
import { Site } from "../site/Site.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { makeLiveQuestions } from "./liveQuestions.ts";
import { asServer, credentialsOf, targetOf } from "./ownServers.ts";
import type { OwnServers } from "./ownServers.ts";
import { makeServerPlaces } from "./serverPlaces.ts";
import { makeSending } from "./sending.ts";

/** How many calls of a thread to servers go on at the same time. */
const CALLS_AT_ONCE = 16;

const failedText = (
  server: McpServer,
  error: Exclude<McpError, { readonly _tag: "McpSignInNeeded" }>,
  isReadOnly: boolean,
): string => {
  if (error._tag === "McpRefused") {
    return `${server.name} refused the call: ${error.detail}`;
  }
  const mayBeDone = error._tag === "McpUnreachable" && error.reason._tag !== "Blocked" && !isReadOnly;
  return `The call to ${server.name} failed. ${problemOf(server, error).text}${mayBeDone ? " It may have been done all the same: look before you try again." : ""}`;
};

/** What there is to do once a server has answered, or has not. */
type Step =
  | { readonly _tag: "Done"; readonly value: McpToolResult }
  | { readonly _tag: "Ask"; readonly waiting: McpWaiting }
  | { readonly _tag: "SignIn"; readonly needed: McpSignInNeeded }
  | { readonly _tag: "Failed"; readonly error: Exclude<McpError, McpSignInNeeded> };
const stepOf = (outcome: Result.Result<McpOutcome<McpToolResult>, McpError>): Step => {
  if (Result.isFailure(outcome)) {
    const { failure } = outcome;
    return failure._tag === "McpSignInNeeded"
      ? { _tag: "SignIn", needed: failure }
      : { _tag: "Failed", error: failure };
  }
  const { success } = outcome;
  return success._tag === "InputRequired"
    ? { _tag: "Ask", waiting: success.waiting }
    : { _tag: "Done", value: success.value };
};

/** An MCP server as a thread has it. */
interface Found {
  readonly server: McpServer;
  /** The call that has connected it, if that was the agent of the thread itself: connected anew, it is another one. */
  readonly by: CallId | null;
}
const ofOwn = (one: ThreadServer): Found => ({ server: asServer(one), by: one.callId });

interface ServerCallsOptions {
  readonly thread: Pick<Thread.Thread, "id" | "projectId">;
  readonly own: OwnServers;
  /** Told once one that the agent has connected has other tools. */
  readonly changed: Effect.Effect<void>;
}

/** Makes the calls of a thread to MCP servers, over connections of its own. */
export const makeServerCalls = Effect.fn("makeServerCalls")(function* ({
  thread: { id: threadId, projectId },
  own,
  changed,
}: ServerCallsOptions) {
  const ceilings = yield* Ceilings;
  const credentials = yield* Credentials;
  const ofProject = yield* makeOfProject();
  const terminals = yield* Terminals;
  const calls = yield* SentCalls;
  const sending = yield* makeSending(threadId);
  const files = yield* WorkspaceFiles;
  const requests = yield* Requests;
  const servers = yield* McpServers;
  const lists = yield* McpTools;
  const places = yield* makeServerPlaces({ id: threadId, projectId });
  const questions = yield* makeLiveQuestions(threadId);
  const { home } = yield* Site;
  const atOnce = yield* Semaphore.make(CALLS_AT_ONCE);

  // By all that is said of a server, so one that was changed is connected to anew. They stay until the session closes:
  // a server of 2025 may keep something for as long, such as a browser that is open.
  const connections: RcMap.RcMap<Found, McpConnection, McpError> = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (found: Found) {
      const { server, by } = found;
      const ours = by === null ? undefined : own.list().find(({ callId }) => callId === by);
      const connection = yield* openMcp(server, {
        threadId,
        folder: yield* places.folder(server),
        onAsk: questions.ask,
        onBroken: Effect.suspend(() => RcMap.invalidate(connections, found)),
        isOfThread: by !== null,
        ...(by === null || server.at._tag !== "Command"
          ? {}
          : {
              log: (environment, hidden) =>
                terminals.log({
                  thread: { id: threadId, projectId },
                  callId: by,
                  environment,
                  title: `${server.name} (MCP)`,
                  hidden,
                }),
            }),
      });
      if (by !== null || server.at._tag !== "Address") {
        const hear =
          ours === undefined
            ? lists.hear(server, connection)
            : Effect.flatMap(own.hear(ours, connection), (isNew) => (isNew ? changed : Effect.void));
        // Nobody else asks for them: that would start it only for this.
        yield* Stream.make("Tools" as const).pipe(
          Stream.concat(connection.changes),
          Stream.filter((change) => change === "Tools"),
          Stream.runForEach(() => hear),
          Effect.ignore({ log: "Debug", message: "An MCP server does not say what tools it has" }),
          Effect.forkScoped,
        );
      }
      return connection;
    }),
    idleTimeToLive: Duration.infinity,
  });

  /** Asked at every call, so what is turned off stops being reachable at once. */
  const find = Effect.fnUntraced(function* (
    name: McpServerName,
    isOwn: boolean,
  ): Effect.fn.Return<Found, Tool.ToolFailure> {
    const ours = isOwn ? own.find(name) : undefined;
    if (ours !== undefined) {
      const isHad = yield* Effect.orDie(ofProject(projectId));
      const lost = credentialsOf(ours).filter(isOfProject);
      if (lost.length > 0) {
        const all = new Set((yield* credentials.list).filter(isHad).map(({ ref }) => ref));
        if (!lost.every((ref) => all.has(ref))) {
          return yield* Tool.failed(
            `The MCP server ${name} has a credential that is not there for this project any more. Connect it again without it.`,
          );
        }
      }
      return ofOwn(ours);
    }
    const server = (yield* Effect.orDie(servers.usable(projectId, threadId))).find((one) => one.name === name);
    if (server !== undefined && !isOwn) {
      return { server, by: null };
    }
    return yield* Tool.failed(
      (yield* servers.isOff(name))
        ? isOffText(`The MCP server ${name}`)
        : `The MCP server ${name} is not there for this conversation any more.`,
    );
  });

  /**
   * A server that the agent has started does what it is told as a shell does, so a call of it is as much as a command
   * there. What is said of tools counts besides where it can do more than the agent could with `bash`: with credentials
   * that it was given, or for somebody else who has a hand in this.
   */
  const within = (ours: ThreadServer, environment: Environment, tool: string) =>
    Effect.fnUntraced(function* (id: SentCallId) {
      const given = credentialsOf(ours);
      return {
        action: {
          kind: "server.call",
          target: environment.name,
          about: `${tool} of ${ours.name}${given.length === 0 ? "" : `, which has ${given.join(", ")}`}`,
          place: { isWholeComputer: isWholeComputer(environment) },
          isNeverInSandbox: true,
        } as const,
        isTool: given.length > 0 || (yield* ceilings.of(id)) !== undefined,
      };
    });

  /** All of a round at once: one at a time would keep a person coming back. */
  const askAll = Effect.fnUntraced(function* (callId: CallId, waiting: McpWaiting, round: number) {
    const answers = yield* Effect.forEach(
      waiting.asks,
      Effect.fnUntraced(function* ({ key, ask }) {
        return { key, answer: yield* requests.ask({ threadId, callId, key: `mcp:${round}:${key}`, ask }) };
      }),
      { concurrency: "unbounded" },
    );
    return { waiting, answers } satisfies McpAnswered;
  });

  /** Makes the request once, or once more if the server had only forgotten the connection there was. */
  const send = Effect.fn("ThreadServers.send")(
    function* (
      found: Found,
      tool: Offered["tool"],
      input: JsonObject,
      answered: McpAnswered | undefined,
      { callId, output }: Tool.ToolCall,
      beforeSend: Effect.Effect<void>,
    ) {
      const connection = yield* RcMap.get(connections, found);
      yield* beforeSend;
      yield* questions.during(callId);
      return yield* connection.callTool(tool.name, input, {
        callId,
        onProgress: ({ progress, total, message }) =>
          Effect.sync(() => output(`${message ?? "Working"} (${progress}${total === null ? "" : `/${total}`})\n`)),
        ...(answered === undefined ? {} : { answered }),
      });
    },
    Effect.scoped,
    (effect) => Semaphore.withPermits(atOnce, 1)(effect),
    Effect.retry({ times: 1, while: (error) => error._tag === "McpUnreachable" && error.reason._tag === "Ended" }),
  );

  /** Has the person sign in. Only they can say what else to sign in with, or whether to do without. */
  const signIn = Effect.fnUntraced(function* (
    server: McpServer,
    needed: McpSignInNeeded,
    target: string,
    { callId, key }: { readonly callId: CallId; readonly key: string },
  ) {
    const { name } = server;
    const { text } = problemOf(server, needed);
    if (needed.reason === "Forbidden" || server.signIn._tag === "Credential") {
      return yield* Tool.failed(
        `The call to ${name} was not made. ${text} Tell the person, who can change how Loft signs in to it in Connections, under MCP.`,
      );
    }
    const answer = yield* requests.ask({
      threadId,
      callId,
      key,
      ask: {
        _tag: "Visit",
        from: server.title,
        message: `${text} The agent wants to call ${target}, and goes on by itself once you have signed in.`,
        url: settingsUrl(home, name),
      },
    });
    if (answer._tag === "Visited") {
      return undefined;
    }
    const note = answer._tag === "Declined" ? answer.note : undefined;
    return yield* Tool.failed(
      `${answererOf(answer)} did not sign in to ${name}${note === undefined ? ". Go on without it, or say in your answer what you could not do." : ` and says:\n\n${note}`}`,
    );
  });

  const call = Effect.fn("ThreadServers.call")(function* (
    { name, isOwn }: { readonly name: McpServerName; readonly isOwn: boolean },
    { tool, schema }: Offered,
    given: unknown,
    asked: Tool.ToolCall,
  ) {
    const { callId, inScript } = asked;
    const id = { threadId, callId };
    const ours = isOwn ? own.find(name) : undefined;
    const environment = ours && (yield* places.of(ours));
    const target = ours === undefined ? `${name}/${tool.name}` : targetOf(ours, environment?.name, tool.name);
    const { isReadOnly, isIdempotent } = tool.hints;
    const mayRepeat = isReadOnly || isIdempotent;
    // One that is gone is told of below.
    const title = yield* find(name, isOwn).pipe(
      Effect.map(({ server }) => server.title),
      Effect.orElseSucceed(() => name),
    );
    const called = title === name ? undefined : `${title} · ${tool.name}`;
    const { input, state } = yield* sending.begin(asked, given, {
      target,
      called,
      category: categoryOf({ name: tool.name, ...tool.hints }),
      mayRepeat,
      restore: schema.restore,
      isThere: Effect.flatMap(find(name, isOwn), ({ server }) => places.canBeUsed(server)),
      ...(ours === undefined || environment === undefined ? {} : { within: within(ours, environment, tool.name) }),
    });

    let { round } = state;
    let signIns = 0;
    let answered = state.waiting === null ? undefined : yield* askAll(callId, state.waiting, round);
    for (;;) {
      const found = yield* find(name, isOwn);
      const { server } = found;
      let waitsAgain: (() => void) | undefined;
      const beforeSend = Effect.gen(function* () {
        if (!mayRepeat && waitsAgain === undefined) {
          waitsAgain = yield* yield* Tool.CallNeedsEnd;
        }
        yield* calls.sent(id);
      });
      const step = stepOf(
        yield* places
          .awake(server)
          .pipe(Effect.andThen(Effect.result(send(found, tool, input, answered, asked, beforeSend))), Effect.scoped),
      );
      switch (step._tag) {
        case "Failed":
          return yield* Tool.failed(failedText(server, step.error, isReadOnly));
        case "SignIn":
          yield* calls.refused(id);
          waitsAgain?.();
          if (isOwn) {
            return yield* Tool.failed(
              `The call to ${name} was not made. ${problemOf(server, step.needed).text} Connect it again with a \`credential\`, or ask the person to add it in Connections, under MCP, where they can sign in on its page.`,
            );
          }
          yield* signIn(server, step.needed, called ?? target, { callId, key: `mcp-sign-in:${signIns}` });
          signIns += 1;
          break;
        case "Ask":
          round += 1;
          yield* calls.asked(id, step.waiting);
          waitsAgain?.();
          answered = yield* askAll(callId, step.waiting, round);
          break;
        case "Done": {
          const place = {
            projectId,
            server: name,
            tool: tool.name,
            hasSchema: tool.outputSchema !== undefined,
            callId,
            inScript,
          };
          const answer = yield* Effect.provideService(toolOutputOf(step.value, place), WorkspaceFiles, files);
          yield* sending.answered(asked, answer.text);
          return step.value.isError ? yield* Tool.failed(answer.text) : answer;
        }
      }
    }
  });

  return {
    call,
    /** Starts or reaches one that the agent has connected just now, and answers with the connection to it. */
    connect: Effect.fnUntraced(function* (ours: ThreadServer) {
      const found = ofOwn(ours);
      yield* places.awake(found.server);
      const connection = yield* RcMap.get(connections, found);
      yield* own.hear(ours, connection);
      return connection;
    }),
    /** Ends what goes on with one, before it is connected anew or no more. */
    letGo: (ours: ThreadServer) => RcMap.invalidate(connections, ofOwn(ours)),
  };
});
