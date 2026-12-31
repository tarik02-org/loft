import type { SessionStore } from "@anthropic-ai/claude-agent-sdk";
import { modelIdOf } from "@loft/domain/Model";
import type { EngineFailed, SessionSettings } from "@loft/engine/Engine";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

import { openProgram } from "./ClaudeProgram.ts";
import type { Program } from "./ClaudeProgram.ts";
import type { Place, Unreached } from "./Place.ts";
import type { Programs } from "./Programs.ts";
import type { SessionRows } from "./SessionRows.ts";
import { makeToolServer } from "./ToolServer.ts";
import type { ToolServer } from "./ToolServer.ts";
import type { makeCalls } from "./calls.ts";
import type { Begins } from "./isolation.ts";
import { readClaudeOptions } from "./options.ts";
import type { ClaudeOptions } from "./options.ts";
import { keptIn } from "./said.ts";
import type { Said, Totals } from "./said.ts";
import { makeTranslation } from "./translation.ts";
import type { Owed } from "./usageLedger.ts";

/** A program that runs. */
export interface Run {
  readonly name: symbol;
  readonly program: Program;
  readonly scope: Scope.Closeable;
  readonly own: ClaudeOptions;
  readonly toolServer: ToolServer;
  readonly translate: ReturnType<typeof makeTranslation>;
  /** Where it is, for a person. */
  readonly host: string;
  readonly since: number;
  /** It has said that it has Loft's tools, which it does as it begins with its first turn. */
  hasTools: boolean;
  /** Whether it had nothing to do once, and so was well. */
  hasRested: boolean;
}

/** What becomes of a run, in order. */
export type RunEvent =
  | { readonly _tag: "Started"; readonly run: Run }
  /** No program can work with the model that was chosen. */
  | { readonly _tag: "Unreached"; readonly why: Unreached }
  | { readonly _tag: "Said"; readonly run: symbol; readonly said: Said }
  | { readonly _tag: "Ended"; readonly run: symbol; readonly error: EngineFailed };

export interface RunsOptions {
  readonly place: Place;
  readonly native: string;
  readonly programs: Programs;
  readonly rows: SessionRows;
  readonly store: SessionStore;
  readonly calls: Effect.Success<ReturnType<typeof makeCalls>>;
  readonly messageOf: (uuid: string) => string | undefined;
  /** Where they run. */
  readonly scope: Scope.Scope;
  readonly begins: () => Begins;
  /** What was used before and is not told yet. Asked once: from then on the run has to tell it. */
  readonly owes: () => Owed | undefined;
  readonly emit: (event: RunEvent) => void;
}

/** Starts a program that goes on with the session. */
export const makeOpenRun = Effect.fnUntraced(function* ({
  place,
  native,
  programs,
  rows,
  store,
  calls,
  messageOf,
  scope,
  begins,
  owes,
  emit,
}: RunsOptions) {
  const clock = yield* Clock.Clock;
  const now = () => clock.currentTimeMillisUnsafe();
  return Effect.fnUntraced(
    function* (chosen: SessionSettings, resumesTurn: boolean) {
      const reached = yield* place.reach(chosen.model.id);
      const own = yield* readClaudeOptions(chosen.options);
      const runScope = yield* Scope.fork(scope);
      const runName = Symbol("run");
      const since = now();
      yield* Effect.gen(function* () {
        yield* programs.enter;
        const kept = keptIn(yield* rows.costs);
        const before: Totals = kept?.type === "cost-state" ? kept.modelUsage : {};
        const { id, price } = chosen.model;
        yield* rows.runsOn({ id, price });
        const toolServer = yield* makeToolServer({ tools: calls.listed, call: calls.call });
        const program = yield* openProgram({
          reached,
          native,
          begins: begins(),
          goesOn: resumesTurn,
          settings: chosen,
          own,
          store,
          toolServer,
          hears: (said) => {
            if (said.type === "rate_limit_event") {
              reached.plan?.said(said.rate_limit_info);
            }
            emit({ _tag: "Said", run: runName, said });
          },
          ended: (error) => emit({ _tag: "Ended", run: runName, error }),
        });
        yield* reached.plan?.runs(program.usage) ?? Effect.void;
        const owed = owes();
        const translate = makeTranslation({
          messageOf,
          answered: calls.answered,
          account: reached.account,
          model: (fallback) =>
            fallback === undefined ? { id, price } : { id: modelIdOf(reached.provider, fallback), price: null },
          before,
          ...(owed === undefined ? {} : { owes: owed }),
          now,
        });
        const run: Run = {
          name: runName,
          program,
          scope: runScope,
          own,
          toolServer,
          translate,
          host: reached.account?.host ?? "Loft's server",
          since,
          hasTools: false,
          hasRested: false,
        };
        emit({ _tag: "Started", run });
      }).pipe(
        Scope.provide(runScope),
        Effect.onError((cause) => Scope.close(runScope, Exit.failCause(cause))),
      );
    },
    Effect.catchTag("Unreached", (why) =>
      Effect.sync(() => {
        emit({ _tag: "Unreached", why });
      }),
    ),
  );
});
