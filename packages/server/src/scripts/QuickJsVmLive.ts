import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerUrl } from "../site/serverUrl.ts";
import { explained, prepared } from "./explain.ts";
import { calledIn, inWords } from "./scriptCalls.ts";
import { API, DONE, EMIT, SAY, ScriptVm, STOP, STOPPABLE } from "./ScriptVm.ts";

/** The bundle has it beside this module too. */
const WORKER = import.meta.url.endsWith(".ts") ? "./quickJsWorker.ts" : "./quickJsWorker.mjs";
/** The most memory that a script gets, with all that it holds in arrays of bytes. */
const MEMORY_BYTES = 256 * 2 ** 20;
/** How many scripts have a thread at the same time, of all agents. The next one waits, and one that waits long gives its up. */
const AT_ONCE = 8;

const decodeInput = Schema.decodeUnknownOption(Schema.Json);

/** QuickJS in WebAssembly, in a thread for each script. */
export const makeQuickJsVm = Effect.fn("makeQuickJsVm")(function* () {
  const baseUrl = (yield* ServerUrl) ?? import.meta.url;
  const places = yield* Semaphore.make(AT_ONCE);
  const sandbox = yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new CodemodeSandbox({
          memoryLimitBytes: MEMORY_BYTES,
          workerUrl: new URL(WORKER, baseUrl),
        }),
    ),
    (opened) => Effect.promise(() => opened.close()),
  );
  return ScriptVm.of({
    open: Effect.fnUntraced(function* ({ code, start, heard }) {
      yield* Effect.acquireRelease(Semaphore.take(places, 1), () => Semaphore.release(places, 1), {
        interruptible: true,
      });
      const closing = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (controller) => Effect.sync(() => controller.abort()),
      );
      const { code: ready, problem } = prepared(code);
      /** The tools that it calls, by the numbers of the calls. */
      const names = new Map<number, string>();
      const run = sandbox.start(ready, {
        startedAt: start.startedAt,
        seed: start.seed,
        tools: start.tools.map((name) => ({ name, jsName: name })),
        globals: [API, DONE, EMIT, SAY, STOPPABLE, STOP].map((name) => ({ name, spread: true })),
        signal: closing.signal,
        onCall: ({ id, name, args }) => {
          const call = { n: id, name, input: Option.getOrElse(decodeInput(args), () => null) };
          names.set(id, calledIn(call).name);
          heard({ _tag: "Called", call });
        },
        onIdle: () => {
          heard({ _tag: "Rests" });
        },
      });
      yield* Effect.promise(() => run.result).pipe(
        Effect.map((result) =>
          heard({
            _tag: "Ended",
            end: {
              isError: !result.ok,
              text: result.ok
                ? result.value === undefined
                  ? undefined
                  : inWords(result.value)
                : explained(result.error.stack ?? result.error.message, { code, problem, tools: start.tools }),
              printed: result.output.flatMap((item) => (item.type === "text" ? [item.text] : [])),
            },
          }),
        ),
        Effect.forkScoped,
      );
      let place = 0;
      return {
        answer: ({ n, at, value, isError }) => {
          if (!run.finished) {
            place += 1;
            run.deliver(
              place,
              at,
              n,
              isError ? { ok: false, message: `${names.get(n)}: ${inWords(value)}` } : { ok: true, value },
            );
          }
        },
      };
    }),
  });
});

export const QuickJsVmLive = Layer.effect(ScriptVm, makeQuickJsVm());
