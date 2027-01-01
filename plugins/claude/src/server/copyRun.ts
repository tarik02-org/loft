import type { SessionStore, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { modelIdOf } from "@loft/domain/Model";
import { EngineFailed } from "@loft/engine/Engine";
import type { SessionSettings, Used } from "@loft/engine/Engine";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { openProgram } from "./ClaudeProgram.ts";
import { renamed } from "./SessionRows.ts";
import { makeToolServer } from "./ToolServer.ts";
import type { RunsOptions } from "./openRun.ts";
import { readClaudeOptions } from "./options.ts";
import { keptIn } from "./said.ts";
import type { Said, Totals } from "./said.ts";
import { makeTranslation } from "./translation.ts";

/** A summary of a session as it was, which was made while it went on. */
export interface ReadySummary {
  /** Of how many of its lines. */
  readonly copied: number;
  /** What the program wrote for it, as if the session had it. */
  readonly written: ReadonlyArray<SessionStoreEntry>;
  readonly used: Used["models"];
}

/** A model may think for long over a long conversation. */
const LONGEST = "15 minutes";

const failed = (why: string) => new EngineFailed({ operation: "sum up beside", cause: new Error(why) });

/**
 * Has a program of its own sum up a copy of the session, with all that the model is asked with there, so that the provider
 * reads what it keeps. The copy is in memory alone, and nothing is left of it.
 */
export const sumUpCopy = Effect.fn("sumUpCopy")(
  function* (
    { place, native, programs, calls }: Pick<RunsOptions, "calls" | "native" | "place" | "programs">,
    settings: SessionSettings,
    /** Those of the session up to a whole step. */
    lines: ReadonlyArray<SessionStoreEntry>,
  ) {
    const reached = yield* Effect.catchTag(place.reach(settings.model.id), "Unreached", ({ reason }) => failed(reason));
    const clock = yield* Clock.Clock;
    const own = yield* readClaudeOptions(settings.options);
    const id = yield* Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());
    const copy = [...(yield* renamed(lines, native, id))];
    const store: SessionStore = {
      load: ({ subpath }) => Promise.resolve(subpath === undefined || subpath === "" ? [...copy] : null),
      append: ({ subpath }, entries) => {
        if (subpath === undefined || subpath === "") {
          copy.push(...entries);
        }
        return Promise.resolve();
      },
    };
    const costs = copy.flatMap((line) => {
      const kept = keptIn(line);
      return kept?.type === "cost-state" ? [kept.modelUsage] : [];
    });
    const before: Totals = costs.at(-1) ?? {};
    const translate = makeTranslation({
      messageOf: () => undefined,
      model: (fallback) =>
        fallback === undefined
          ? { id: settings.model.id, price: settings.model.price }
          : { id: modelIdOf(reached.provider, fallback), price: null },
      before,
      now: () => clock.currentTimeMillisUnsafe(),
    });
    const done = yield* Deferred.make<Used["models"], EngineFailed>();
    const hear = (said: Said) => {
      if (said.type !== "result") {
        translate.said(said);
        return;
      }
      const ended = translate.end(said, false).ended();
      const isWell = said.subtype === "success" && !said.is_error;
      Deferred.doneUnsafe(
        done,
        isWell ? Effect.succeed("used" in ended ? ended.used.models : {}) : Effect.fail(failed(said.subtype)),
      );
    };
    // Its program ends before the lines are looked at: it has written all of them by then.
    const used = yield* Effect.scoped(
      Effect.gen(function* () {
        yield* programs.enter;
        const program = yield* openProgram({
          reached,
          native: id,
          begins: { _tag: "Resume" },
          goesOn: false,
          settings,
          own,
          store,
          toolServer: yield* makeToolServer({
            // The model is asked with them, and has no use for any.
            tools: calls.listed,
            call: () => Effect.succeed({ output: { text: "This is not run." }, isError: true }),
          }),
          hears: hear,
          ended: (error) => {
            Deferred.doneUnsafe(done, Effect.fail(error));
          },
        }).pipe(Effect.catchTag("Unreached", ({ reason }) => Effect.fail(failed(reason))));
        program.give({ command: "/compact" });
        const took = yield* Deferred.await(done);
        program.rests(true);
        return took;
      }),
    );
    const written = yield* renamed(copy.slice(lines.length), id, native);
    return { copied: lines.length, written, used } satisfies ReadySummary;
  },
  Effect.timeoutOrElse({ duration: LONGEST, orElse: () => Effect.fail(failed("it took too long")) }),
);
