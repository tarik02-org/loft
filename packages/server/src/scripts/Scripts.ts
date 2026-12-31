import { callOfScript } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import { evidentSecretsIn, replaceEvidentSecrets } from "@loft/domain/evidentSecret";
import type { EngineLive, LeaseLost } from "@loft/engine/Engine";
import { SCRIPT_TOOL } from "@loft/domain/OwnTool";
import type { OwnTool } from "@loft/domain/OwnTool";
import type { SecretHandle } from "@loft/domain/SecretHandle";
import * as JsonText from "@loft/utils/JsonText";
import type * as Thread from "@loft/domain/Thread";
import { metOnce } from "@loft/domain/Who";
import type { Met } from "@loft/domain/Who";
import * as Tool from "@loft/engine/Tool";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Random from "effect/Random";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import { throughOutages } from "@loft/database/statements";
import { ask, asked, makeAtomically } from "@loft/database/Store";
import * as Excerpt from "@loft/utils/Excerpt";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Plural from "@loft/utils/Plural";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { CommandEnd, commandWords } from "./commandAnswer.ts";
import { findApi, isUnlisted, toolMeant, toolsByName } from "./catalog.ts";
import { makeHiding } from "./hiding.ts";
import type { Hiding, MaskOf } from "./hiding.ts";
import { progressOf, runScript } from "./runScript.ts";
import { calledIn, emittedIn, inWords, isAside, stoppedBy } from "./scriptCalls.ts";
import type { Emitted } from "./scriptCalls.ts";
import type { EndedScript, ScriptProgress } from "./runScript.ts";
import { ScriptJournal } from "./ScriptJournal.ts";
import type { ScriptRecord } from "./ScriptJournal.ts";
import { ScriptSecrets } from "./ScriptSecrets.ts";
import { API, EMIT, ScriptVm } from "./ScriptVm.ts";
import type { CallAnswer, MadeCall } from "./ScriptVm.ts";

const isInBackground = Schema.is(Schema.Struct({ background: Schema.Literal(true) }));

const DESCRIPTION = `Run JavaScript in a sandbox: \`code\` is the body of an async function. Types are allowed, and ignored. Tools are \`await tools.<name>(args)\`, with the arguments they have outside: all that you are offered, and those that are not listed. A call answers with a value of the type that \`api\` shows, mostly a text, and throws if it failed. That of \`tools.bash\` is \`{ output, exitCode }\`, and it does not throw for a code other than 0. Only what you \`return\` or \`console.log\` comes back, and what tools that are not listed show as pictures: so filter, join and count in the script, and start calls that do not need each other together, with \`Promise.all\`. \`Buffer\`, \`URL\` and \`structuredClone\` are there, and nothing else of Node or a browser: no \`fetch\`, \`fs\`, \`process\`, \`require\`, \`Intl\` or timers.
\`await api("bash", …)\` shows how tools are called and what they answer, \`await api("<server>")\` those of a server, and \`await api({ query: "what you want to do", namespace: "<server>" })\` finds some to call in a script.
\`await tools.wait_for_threads({ threads })\` waits, however long it takes, for what threads answer that the script started or wrote to, subagents too: give it what those calls answered. What the script takes so is not told to you again; the rest comes as messages once it is over.
\`emit(value)\` hands out a result at once: the person sees it, and it stays if the script fails or is stopped. With \`background: true\` you go on at once, and are told of what it hands out in messages; \`emit(value, { wake: false })\` is only for the person. A single call is stopped by \`tools.bash(args, { timeout: 60_000 })\`, in milliseconds, or by the \`{ signal }\` of an \`AbortController\`.
When a tool such as \`aperture__execute\` redacts a secret in a script, it returns an opaque handle (\`loft:secret/<id>\`) valid only until this script ends: pass it directly to \`save_credential\` or the \`credentials\` of \`bash\`.`;

const BASH = "bash" satisfies OwnTool;

const LONGEST_RESULT = 40_000;
const TOO_LONG = "It was done, and its answer is longer than a script can take: ask for less at once.";
const LONGEST_INPUT = 200;
/** The most pictures that come with the answer of a script. */
const MOST_IMAGES = 4;
const LONGEST_ERROR = 500;

const OF_BEFORE =
  "Loft was updated while this script ran, and cannot go on with it. It was not run again, and nobody knows how far it got: look at how things are before you do the rest.";

const isCommand = Schema.is(CommandEnd);
/** Whether a command has answered it with a text, as they did once: the rest of the script would be about that. */
const isOfBefore = ({ made, answers }: ScriptRecord) => {
  const commands = new Set(made.filter((call) => calledIn(call).name === BASH).map(({ n }) => n));
  return answers.some(({ n, value, isError }) => commands.has(n) && !isError && !isCommand(value));
};

/** What went wrong with a call, for a person. A command whose code says so is among them, though its script goes on. */
const troubleOf = (name: string, { value, isError }: CallAnswer): string | null =>
  isError ? inWords(value) : name === BASH && isCommand(value) && value.exitCode !== 0 ? commandWords(value) : null;

/** What a person sees of the calls. One without an answer runs, or was stopped with its script. */
const shownCalls = (callId: CallId, { made: calls, answers }: ScriptProgress, isRunning: boolean, hiding?: Hiding) => {
  const made = hiding === undefined ? [...calls.values()] : [...calls.values()].map(hiding.call);
  const answered = new Map(answers.map((answer) => [answer.n, hiding?.answer(answer) ?? answer]));
  const stopped = new Set(made.map((call) => stoppedBy(call, made)?.n));
  return made.flatMap((call): ReadonlyArray<Thread.ScriptCall> => {
    const { n } = call;
    const { name, input } = calledIn(call);
    const answer = answered.get(n);
    const isStopped = stopped.has(n) && answer?.isError === true;
    const trouble = answer === undefined ? null : troubleOf(name, answer);
    const quiet = emittedIn([call], LONGEST_INPUT).find(({ isTold }) => !isTold);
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
            input: Excerpt.start(JsonText.of(input), LONGEST_INPUT),
            state: isStopped
              ? "stopped"
              : answer === undefined
                ? isRunning
                  ? "running"
                  : "stopped"
                : trouble === null
                  ? "done"
                  : "failed",
            error: trouble === null || isStopped ? null : Excerpt.start(trouble, LONGEST_ERROR),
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
const toldIn = (calls: Iterable<MadeCall>) => emittedIn(calls, LONGEST_RESULT).filter(({ isTold }) => isTold);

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
  /**
   * Hands the agent what a script gives out, if it went on without that: then it answers so. Otherwise the agent has it
   * with the result. Each is told once, however often it is handed over.
   */
  readonly handOut: (callId: CallId, emitted: ReadonlyArray<Emitted>) => Effect.Effect<boolean>;
  /** Says that there is something of that, once it is written down. */
  readonly handedOut: Effect.Effect<void>;
  readonly maskOf: MaskOf;
  /** Hides something in what is kept of the answers to the calls of a script, beside its journal. */
  readonly hideOutputs: (callId: CallId, hidden: (text: string) => string) => Effect.Effect<void>;
}

/** The scripts of one thread: a tool like any other, whichever engine calls it. */
export const makeScripts = Effect.fn("makeScripts")(function* ({
  threadId,
  tools,
  awaitNamed,
  guard,
  changed,
  handOut,
  handedOut,
  maskOf,
  hideOutputs,
}: ScriptsOptions) {
  const journal = yield* ScriptJournal;
  const scriptSecrets = yield* ScriptSecrets;
  const knownSecrets = yield* KnownSecrets;
  const vm = yield* ScriptVm;
  const atomically = yield* makeAtomically;
  /** Those that run, as far as they are to be shown. */
  const running = new Map<CallId, { readonly progress: ScriptProgress; readonly hiding: Hiding }>();

  const written = (write: Effect.Effect<unknown, SqlError.SqlError>) =>
    throughOutages(atomically(Effect.andThen(guard, Effect.asVoid(write))));

  const tool = Tool.own({
    name: SCRIPT_TOOL,
    description: DESCRIPTION,
    input: Schema.Struct({
      code: Schema.String.annotate({ description: "JavaScript, with a comment first" }),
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
    run: Effect.fnUntraced(function* ({ code }, call) {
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
      if (record === undefined || isOfBefore(record)) {
        return yield* Tool.failed(OF_BEFORE);
      }
      const progress = progressOf(record);
      const hiding = makeHiding(maskOf);
      running.set(call.callId, { progress, hiding });
      changed();
      const secretKey = `script:${threadId}:${call.callId}`;
      const activeSecrets: Array<Redacted.Redacted> = [];
      let needsScrub = false;
      const rememberSecret = (secret: Redacted.Redacted) => {
        if (hiding.add(Redacted.value(secret))) {
          needsScrub = true;
        }
        activeSecrets.push(secret);
        knownSecrets.know(secretKey, activeSecrets);
      };
      if (record.answers.length > 0) {
        for (const prior of yield* scriptSecrets.list(id)) {
          rememberSecret(prior);
        }
        needsScrub = false;
      }
      const storeSecret = Effect.fnUntraced(function* (secret: Redacted.Redacted, what = "a secret") {
        const handle = yield* scriptSecrets.store(id, secret, what);
        rememberSecret(secret);
        return handle;
      });
      const secretVault: Tool.SecretVault = {
        store: storeSecret,
        redact: Effect.fnUntraced(function* (text: string) {
          const found = evidentSecretsIn(text);
          if (found.length === 0) {
            return hiding.isOn() ? hiding.text(text) : text;
          }
          const byValue = new Map<string, SecretHandle>();
          for (const one of found) {
            if (!one.whole) {
              // Truncated PEM key: mask all bytes without issuing a broken handle.
              rememberSecret(Redacted.make(one.value));
              continue;
            }
            if (!byValue.has(one.value)) {
              byValue.set(one.value, yield* storeSecret(Redacted.make(one.value), one.what));
            }
          }
          const replaced = replaceEvidentSecrets(text, found, (one) =>
            one.whole ? (byValue.get(one.value) ?? "***") : "***",
          );
          // Mask any non-boundary or encoded duplicates of captured secrets before QuickJS sees them.
          return hiding.text(replaced);
        }),
        describe: (handle: SecretHandle) => scriptSecrets.describe(id, handle),
        resolve: (handle) => scriptSecrets.resolve(id, handle),
      };
      let isOver = false;
      let isTakenOver = false;
      const stopped = new Set<number>();
      /** Whom its calls told of. What they did before a restart is not asked again, and those are left out then. */
      let met: ReadonlyArray<Met> = [];
      /** What tools showed that the agent cannot call without a script, and so would never see. */
      const images: Array<Tool.Image> = [];
      /** The person sees it at once, and an agent that looks at a script that goes on. */
      const show = (calls: ReadonlyArray<MadeCall>) => {
        for (const { text } of emittedIn(calls.map(hiding.call), LONGEST_RESULT)) {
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
        if (one.name === EMIT) {
          return { value: "", isError: false };
        }
        if (name === API) {
          return yield* Effect.try({
            try: () => ({ value: findApi(tools(), Array.isArray(input) ? input : [input]), isError: false }),
            catch: ErrorText.of,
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
            Effect.provideService(Tool.CallSecrets, secretVault),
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
            Effect.map((answer) =>
              activeSecrets.length === 0 ? answer : { ...answer, value: hiding.json(answer.value) },
            ),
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
          ? Effect.asVoid(handOut(call.callId, toldIn([...progress.made.values(), ...calls].map(hiding.call))))
          : Effect.void;
      const hideBefore = Effect.andThen(journal.hide(id, hiding.json), hideOutputs(call.callId, hiding.text));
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
              const isNew = hiding.learn(calls) || needsScrub;
              needsScrub = false;
              return written(
                Effect.all([
                  isNew ? hideBefore : Effect.void,
                  journal.made(id, calls.map(hiding.call)),
                  alsoHandOut(calls),
                ]),
              );
            }),
          answered: (answers, after) =>
            Effect.suspend(() => {
              const shouldScrub = needsScrub;
              needsScrub = false;
              return written(
                Effect.all([
                  shouldScrub ? hideBefore : hiding.isOn() ? hideOutputs(call.callId, hiding.text) : Effect.void,
                  journal.answered(id, answers.map(hiding.answer), after),
                ]),
              );
            }).pipe(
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
        Effect.catchTag("LeaseLost", () => {
          isTakenOver = true;
          return Effect.fail(Tool.failed(Tool.TAKEN_OVER));
        }),
        Effect.onExit((exit) => {
          if (activeSecrets.length > 0) {
            knownSecrets.know(secretKey, []);
          }
          const willResume = isTakenOver || (Exit.hasInterrupts(exit) && call.resumes());
          return willResume ? Effect.void : Effect.ignore(scriptSecrets.wipe(id));
        }),
      );
      const emitted = toldIn([...progress.made.values()].map(hiding.call));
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
      return end.isError
        ? yield* new Tool.ToolFailure({ message: text, ...people })
        : { text, ...people, ...(images.length === 0 ? {} : { images: images.slice(-MOST_IMAGES) }) };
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
      const known = new Set(told.map(({ callId }) => callId));
      return {
        partial,
        tools: [
          ...told.map(({ callId, name }) => ({ callId, name, output: printedBy(callId), calls: callsOf(callId) })),
          // One that goes on after a restart, before the engine does.
          ...[...running.keys()]
            .filter((callId) => !known.has(callId))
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
      return record === undefined
        ? undefined
        : {
            calls: shownCalls(callId, progressOf(record), false),
            emitted: toldIn(record.made),
          };
    }),
  };
});
export type Scripts = Effect.Success<ReturnType<typeof makeScripts>>;
