import { callOfScript } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import type { EngineLive, LeaseLost } from "@loft/engine/Engine";
import { SCRIPT_TOOL } from "@loft/domain/OwnTool";
import type { OwnTool } from "@loft/domain/OwnTool";
import * as JsonText from "@loft/utils/JsonText";
import type * as Thread from "@loft/domain/Thread";
import { metOnce } from "@loft/domain/Who";
import type { Met } from "@loft/domain/Who";
import * as Tool from "@loft/engine/Tool";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import { throughOutages } from "@loft/database/statements";
import { ask, asked, makeAtomically } from "@loft/database/Store";
import * as Excerpt from "@loft/utils/Excerpt";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Plural from "@loft/utils/Plural";
import { CommandEnd, commandWords } from "./commandAnswer.ts";
import { findApi, isUnlisted, toolMeant, toolsByName } from "./catalog.ts";
import { makeHiding } from "./hiding.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import type { Hiding } from "./hiding.ts";
import { progressOf, runScript } from "./runScript.ts";
import { calledIn, emittedIn, finishesQuietly, inWords, isAside, isOutput, stoppedBy } from "./scriptCalls.ts";
import type { Emitted } from "./scriptCalls.ts";
import type { EndedScript, ScriptProgress } from "./runScript.ts";
import { ScriptJournal } from "./ScriptJournal.ts";
import { API, EMIT, SAY, ScriptVm } from "./ScriptVm.ts";
import type { CallAnswer, MadeCall } from "./ScriptVm.ts";

const isInBackground = Schema.is(Schema.Struct({ background: Schema.Literal(true) }));

const DESCRIPTION = `Run JavaScript in a sandbox: \`code\` is the body of an async function. Types are allowed, and ignored. Tools are \`await tools.<name>(args)\`, with the arguments they have outside: all that you are offered, and those that are not listed. A call answers with a value of the type that \`api\` shows, mostly a text, and throws if it failed. That of \`tools.bash\` is \`{ output, exitCode }\`, and it does not throw for a code other than 0. Only what you \`return\` or \`console.log\` comes back, and what tools that are not listed show as pictures: so filter, join and count in the script, and start calls that do not need each other together, with \`Promise.all\`. \`Buffer\`, \`URL\` and \`structuredClone\` are there, and nothing else of Node or a browser: no \`fetch\`, \`fs\`, \`process\`, \`require\`, \`Intl\` or timers.
\`await api("bash", …)\` shows how tools are called and what they answer, \`await api("<server>")\` those of a server, and \`await api({ query: "what you want to do", namespace: "<server>" })\` finds some to call in a script.
\`await tools.wait_for_threads({ threads })\` waits, however long it takes, for what threads answer that the script started or wrote to, subagents too: give it what those calls answered. What the script takes so is not told to you again; the rest comes as messages once it is over.
\`emit(value)\` hands out a result at once: the person sees it, and it stays if the script fails or is stopped. With \`background: true\` you go on at once, and are told of what it hands out in messages; \`emit(value, { wake: false })\` is only for the person. \`say(markdown)\` posts a message in this thread without waking you. End a background script with \`done({ wake: false })\` to skip its completion message on success only. Errors, timeouts and ordinary returns still wake you. With the coding plugin, \`await tools.wait_for_pull({ pull })\` waits for checks across restarts without waking you; inspect \`state\` and \`checked\` before acting.
A single call is stopped by \`tools.bash(args, { timeout: 60_000 })\`, in milliseconds, or by the \`{ signal }\` of an \`AbortController\`.`;

const BASH = "bash" satisfies OwnTool;

const LONGEST_RESULT = 40_000;
const TOO_LONG = "It was done, and its answer is longer than a script can take: ask for less at once.";
const LONGEST_INPUT = 200;
/** The most pictures that come with the answer of a script. */
const MOST_IMAGES = 4;
const LONGEST_ERROR = 500;

const isCommand = Schema.is(CommandEnd);

/** What went wrong with a call, for a person. A command whose code says so is among them, though its script goes on. */
const troubleOf = (name: string, { value, isError }: CallAnswer): string | null =>
  isError ? inWords(value) : name === BASH && isCommand(value) && value.exitCode !== 0 ? commandWords(value) : null;

/** What a person sees of the calls. One without an answer runs, or was stopped with its script. */
const shownCalls = (callId: CallId, { made: calls, answers }: ScriptProgress, isRunning: boolean, hiding: Hiding) => {
  const made = [...calls.values()];
  const answered = new Map(answers.map((answer) => [answer.n, answer]));
  const stopped = new Set(made.map((call) => stoppedBy(call, made)?.n));
  return made.flatMap((call): ReadonlyArray<Thread.ScriptCall> => {
    const { n } = call;
    const { name, input } = calledIn(call);
    const answer = answered.get(n);
    const isStopped = stopped.has(n) && answer?.isError === true;
    const trouble = answer === undefined ? null : troubleOf(name, answer);
    const quiet = emittedIn([call], LONGEST_INPUT, hiding.text).find(({ isTold }) => !isTold);
    if (quiet !== undefined) {
      // The result of the script has only what its agent is told.
      const said = JsonText.of({ message: quiet.text });
      return [{ callId: callOfScript(callId, n), name: EMIT, input: said, state: "done", error: null }];
    }
    return name === API || isAside(call)
      ? []
      : [
          {
            callId: callOfScript(callId, n),
            name,
            input: Excerpt.start(hiding.text(JsonText.of(input)), LONGEST_INPUT),
            state: isStopped
              ? "stopped"
              : answer === undefined
                ? isRunning
                  ? "running"
                  : "stopped"
                : trouble === null
                  ? "done"
                  : "failed",
            error: trouble === null || isStopped ? null : Excerpt.start(hiding.text(trouble), LONGEST_ERROR),
          },
        ];
  });
};

const textOf = ({ text, printed, left }: EndedScript, emitted: ReadonlyArray<string>): string => {
  const said = [...emitted, ...printed, ...(text === undefined ? [] : [text])];
  const all = [
    ...(said.length === 0
      ? ["The script is done. It returned and printed nothing: `return` what you want to know."]
      : said),
    ...(left === 0
      ? []
      : [
          `${Plural.count(left, "call")} had no answer when the script ended, and so ${left === 1 ? "was" : "were"} stopped or never made. \`await\` every call, also of a function of your own.`,
        ]),
  ].join("\n");
  const half = LONGEST_RESULT / 2;
  return all.length > LONGEST_RESULT
    ? `${Excerpt.clip(all, half)}\n\n[${all.length - LONGEST_RESULT} characters are left out here: return less, or write it to a file]\n\n${Excerpt.clipEnd(all, half)}`
    : all;
};

/** What of it the agent is told. */
const toldIn = (calls: Iterable<MadeCall>, hiding: Hiding) =>
  emittedIn(calls, LONGEST_RESULT, hiding.text).filter(({ isTold }) => isTold);

interface ScriptsOptions {
  readonly threadId: Thread.ThreadId;
  /** All that a script can call now. */
  readonly tools: () => ReadonlyArray<Tool.Tool | Tool.Toolset>;
  /** Waits for tools that the code names and that are still to come. A script has no others than those it begins with. */
  readonly awaitNamed: (code: string) => Effect.Effect<void>;
  /** Refuses who does not run the thread any more. */
  readonly guard: Effect.Effect<void, LeaseLost>;
  /** Something is to be shown of a script that runs. */
  readonly changed: () => void;
  readonly say: (callId: CallId, text: string) => Effect.Effect<void>;
  /**
   * Hands the agent what a script gives out, if it went on without that: then it answers so. Otherwise the agent has it
   * with the result. Each is told once, however often it is handed over.
   */
  readonly handOut: (callId: CallId, emitted: ReadonlyArray<Emitted>) => Effect.Effect<boolean>;
  /** Says that there is something of that, once it is written down. */
  readonly handedOut: Effect.Effect<void>;
}

/** The scripts of one thread: a tool like any other, whichever engine calls it. */
export const makeScripts = Effect.fn("makeScripts")(function* ({
  threadId,
  tools,
  awaitNamed,
  guard,
  changed,
  say,
  handOut,
  handedOut,
}: ScriptsOptions) {
  const known = yield* KnownSecrets;
  const journal = yield* ScriptJournal;
  const vm = yield* ScriptVm;
  const atomically = yield* makeAtomically();
  /** Those that run, as far as they are to be shown. */
  const running = new Map<CallId, { readonly progress: ScriptProgress; readonly hiding: Hiding }>();

  const written = (write: Effect.Effect<unknown, SqlError.SqlError>) =>
    throughOutages(atomically(Effect.andThen(guard, Effect.asVoid(write))));

  const tool = Tool.own({
    name: SCRIPT_TOOL,
    description: DESCRIPTION,
    input: Schema.Struct({
      code: Schema.String.annotate({
        description: "JavaScript, after a `//` comment on what it does: the person sees that instead of the code",
      }),
      background: Schema.optionalKey(
        Schema.Boolean.annotate({
          description: "Whether you go on at once, and are told of what it hands out and of its end in messages",
        }),
      ),
    }),
    // It goes on where it was.
    resumable: true,
    leavable: true,
    inBackground: isInBackground,
    run: Effect.fnUntraced(function* ({ code, background }, call) {
      const id = { threadId, callId: call.callId };
      yield* awaitNamed(code);
      const record = yield* throughOutages(
        asked(
          journal.open(id, {
            seed: yield* Random.nextIntBetween(0, 2 ** 31),
            startedAt: yield* Clock.currentTimeMillis,
            tools: [...toolsByName(tools()).keys()].filter((name) => name !== SCRIPT_TOOL),
          }),
        ),
      );
      if (record === undefined) {
        return yield* Tool.failed("This script no longer exists.");
      }
      const progress = progressOf(record);
      const ref = `script:${threadId}:${call.callId}`;
      const hiding = makeHiding(known.hide, (values) => known.know(ref, values));
      hiding.learn(record.made);
      running.set(call.callId, { progress, hiding });
      changed();
      let isOver = false;
      const stopped = new Set<number>();
      /** Whom its calls told of. What they did before a restart is not asked again, and those are left out then. */
      let met: ReadonlyArray<Met> = [];
      /** What tools showed that the agent cannot call without a script, and so would never see. */
      const images: Array<Tool.Image> = [];
      /** The person sees it at once, and an agent that looks at a script that goes on. */
      const show = (calls: ReadonlyArray<MadeCall>) => {
        for (const { text } of emittedIn(calls, LONGEST_RESULT, hiding.text)) {
          call.output(`${text}\n`);
        }
      };
      show(record.made);
      const stopping = (one: MadeCall) => {
        stopped.add(one.n);
        const { name } = calledIn(one);
        return findTool(name)?.readOnly === true
          ? "The call was stopped."
          : "The call was stopped. What it had done until then is done, and it may have been done whole: look at how things are before you do it again.";
      };
      const findTool = (name: string) => toolMeant(tools(), name);
      /** What a stop of the server waits for on behalf of calls, by their numbers: until what they came to is kept. */
      const holds = new Map<number, ReadonlyArray<() => void>>();
      const needsEnd = yield* Tool.CallNeedsEnd;
      const needsEndOf = (n: number) =>
        Effect.map(needsEnd, (undo) => {
          let isUndone = false;
          const once = () => {
            if (!isUndone) {
              isUndone = true;
              undo();
            }
          };
          holds.set(n, [...(holds.get(n) ?? []), once]);
          return once;
        });
      const make = Effect.fnUntraced(function* (one: MadeCall, isAgain: boolean) {
        const { n } = one;
        const { name, input, deadline = null } = calledIn(one);
        if (isOutput(one)) {
          return { value: "", isError: false };
        }
        if (name === API) {
          return yield* Effect.try({
            try: () => ({ value: findApi(tools(), Array.isArray(input) ? input : [input]), isError: false }),
            catch: ErrorText.of,
            // BOUNDARY: findApi throws untyped JS errors. Its text is the script call’s error result.
          }).pipe(Effect.catch((value) => Effect.succeed({ value, isError: true })));
        }
        const called = findTool(name);
        if (called === undefined) {
          return { value: `There is no tool ${name} any more.`, isError: true };
        }
        if (isAgain && !called.resumable) {
          return { value: Tool.CUT_OFF, isError: true };
        }
        yield* called.resumable ? Effect.void : needsEndOf(n);
        const isScriptsAlone = isUnlisted(tools(), called);
        const answered = called
          .run(input ?? {}, {
            callId: callOfScript(call.callId, n),
            inScript: true,
            output: () => {},
            // One that the script did not wait for is over with it.
            resumes: () => !isOver && !stopped.has(n) && call.resumes(),
          })
          .pipe(
            Effect.provideService(Tool.CallNeedsEnd, needsEndOf(n)),
            Effect.map((output) => {
              const { text, value: given, people = [], images: shown = [] } = Tool.outputOf(output);
              const value = called.answers === undefined ? undefined : given;
              met = metOnce([...met, ...people]);
              if (isScriptsAlone) {
                images.push(...shown);
              }
              return value !== undefined && JsonText.of(value).length > Tool.LONGEST_FOR_SCRIPT
                ? { value: TOO_LONG, isError: true }
                : { value: value ?? text, isError: false };
            }),
            Effect.catchTag("ToolFailure", ({ message }) => Effect.succeed({ value: message, isError: true })),
            Effect.catchCauseIf(Cause.hasDies, () => Effect.succeed({ value: "The tool broke.", isError: true })),
          );
        if (deadline === null) {
          return yield* answered;
        }
        return yield* Effect.raceFirst(
          answered,
          Effect.gen(function* () {
            yield* Effect.sleep(Math.max(0, deadline - (yield* Clock.currentTimeMillis)));
            return { value: `Its time was over. ${stopping(one)}`, isError: true };
          }),
        );
      });
      /** With all from before, as its agent may have gone on without it only since then. */
      const alsoHandOut = (calls: ReadonlyArray<MadeCall>) =>
        calls.some(({ name }) => name === EMIT)
          ? Effect.asVoid(handOut(call.callId, toldIn([...progress.made.values(), ...calls], hiding)))
          : Effect.void;
      const end = yield* runScript({
        code,
        vm,
        start: record.start,
        progress,
        make,
        stopping,
        journal: {
          made: (calls) =>
            Effect.suspend(() => {
              hiding.learn(calls);
              return written(
                Effect.gen(function* () {
                  const added = yield* journal.made(id, calls);
                  for (const { n, name, input } of calls) {
                    if (name === SAY && added.has(n) && Array.isArray(input) && typeof input[0] === "string") {
                      yield* say(call.callId, Excerpt.counted(hiding.text(input[0]), LONGEST_RESULT));
                    }
                  }
                  yield* alsoHandOut(calls);
                }),
              );
            }),
          answered: (answers, after) =>
            written(journal.answered(id, answers, after)).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  for (const { n } of answers) {
                    holds.get(n)?.forEach((undo) => {
                      undo();
                    });
                    holds.delete(n);
                  }
                }),
              ),
            ),
        },
        changed: (calls) =>
          Effect.suspend(() => {
            show(calls);
            changed();
            return calls.some(({ name }) => name === EMIT) ? handedOut : Effect.void;
          }),
        ended: () => {
          isOver = true;
        },
      }).pipe(
        Effect.ensuring(Effect.sync(() => known.know(ref, []))),
        Effect.catchTag("LeaseLost", () => Effect.fail(Tool.failed(Tool.TAKEN_OVER))),
      );
      const emitted = toldIn(progress.made.values(), hiding);
      const isHandedOut = emitted.length > 0 && (yield* handOut(call.callId, emitted));
      const said = {
        ...end,
        text: end.text === undefined ? undefined : hiding.text(end.text),
        printed: end.printed.map(hiding.text),
      };
      const text = [
        textOf(said, isHandedOut ? [] : emitted.map((one) => one.text)),
        ...(images.length > MOST_IMAGES && !end.isError
          ? [`Only the last ${MOST_IMAGES} of ${images.length} pictures are shown.`]
          : []),
      ].join("\n");
      const people = met.length === 0 ? {} : { people: met };
      const quiet =
        background === true && end.left === 0 && !end.text && finishesQuietly([...progress.made.values()].at(-1));
      return end.isError
        ? yield* new Tool.ToolFailure({ message: text, ...people })
        : {
            text,
            ...people,
            ...(quiet ? { isQuiet: true as const } : {}),
            ...(images.length === 0 ? {} : { images: images.slice(-MOST_IMAGES) }),
          };
    }),
  });

  /** What a script that runs has called; nothing for another call. */
  const callsOf = (callId: CallId): ReadonlyArray<Thread.ScriptCall> => {
    const script = running.get(callId);
    return script === undefined ? [] : shownCalls(callId, script.progress, true, script.hiding);
  };

  return {
    tool,
    callsOf,
    /** What is live, with what calls print and scripts call: engines need know nothing of that. */
    shown: ({ partial, tools: told }: EngineLive, printedBy: (callId: CallId) => string): Thread.Live => {
      const live = new Set(told.map(({ callId }) => callId));
      return {
        partial,
        tools: [
          ...told.map(({ callId, name }) => ({ callId, name, output: printedBy(callId), calls: callsOf(callId) })),
          // One that goes on after a restart, before the engine does.
          ...[...running.keys()]
            .filter((callId) => !live.has(callId))
            .map((callId) => ({ callId, name: SCRIPT_TOOL, output: printedBy(callId), calls: callsOf(callId) })),
        ],
      };
    },
    /** What a script called, once its result is told. In the transaction that writes it, as nothing else has it then. */
    ended: Effect.fnUntraced(function* (callId: CallId) {
      const id = { threadId, callId };
      const record = yield* ask(journal.find(id));
      yield* ask(journal.forget(id));
      running.delete(callId);
      if (record === undefined) {
        return undefined;
      }
      const hiding = makeHiding(known.hide);
      hiding.learn(record.made);
      return {
        calls: shownCalls(callId, progressOf(record), false, hiding),
        emitted: toldIn(record.made, hiding),
        preview: (output: string) => Excerpt.counted(hiding.text(output), 4000),
      };
    }),
  };
});
export type Scripts = Effect.Success<ReturnType<typeof makeScripts>>;
