import { partsOf } from "@loft/domain/Model";
import type { SessionSettings } from "@loft/engine/Engine";
import type { Answered, Tool } from "@loft/engine/Tool";
import { Environments } from "@loft/plugin/server/Environments";
import type { HarnessHome } from "@loft/plugin/server/HarnessHome";

import { FOLDER, makeHarnessTools } from "@loft/plugin/server/HarnessTools";
import type { HarnessTools } from "@loft/plugin/server/HarnessTools";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { away, isGone, isSignedOut, startAcp, Unreached } from "./AcpProgram.ts";
import type { AcpFailed, AcpProgram } from "./AcpProgram.ts";
import { variablesOf } from "./antigravity.ts";
import { agentOf, configure, directoryOf } from "./scripts.ts";
import type { Update } from "./updates.ts";

/** From when it has read the list of tools until its agent has them. */
const TIME_TO_KNOW = "100 millis";

const ELSEWHERE = "You run on another machine than your tools: what they show and change is there, and not here.";

const Named = Schema.Struct({ sessionId: Schema.String });
const decodeNamed = Schema.decodeUnknownEffect(Named);

/** There is no such conversation any more. */
export class ConversationGone extends Schema.TaggedError<ConversationGone>()("ConversationGone", {}) {}

/** A process of Antigravity with one agent, and Loft's tools. */
export interface Run extends Pick<HarnessTools, "change">, AcpProgram {
  readonly _tag: "Running";
  /** Whether its agent gets all tools that there are now. It takes in none for a turn that it has begun. */
  readonly hasTools: Effect.Effect<boolean>;
  /** What it calls the conversation. */
  readonly there: string;
  readonly host: string;
  /** What was in the conversation as it was taken up. */
  readonly before: ReadonlyArray<Update>;
  readonly choose: (settings: SessionSettings) => Effect.Effect<void, AcpFailed>;
}

interface RunOptions {
  readonly harness: string;
  /** Loft's name of the session. */
  readonly session: string;
  /** What Antigravity calls it, once there is one. */
  readonly there: string | undefined;
  /** Without them, as they were before. */
  readonly instructions: string | undefined;
  readonly listed: () => ReadonlyArray<Tool>;
  readonly fitting: (text: string) => string;
  readonly call: (request: string | number, name: string, input: unknown) => Effect.Effect<Answered>;
  readonly on: (update: Update) => void;
}
export type OpenRun = (options: RunOptions) => Effect.Effect<Run, Unreached | ConversationGone, Scope.Scope>;

/** Starts the program without an agent of Loft, to ask what it can do. */
export const makeStart = Effect.fnUntraced(function* ({ ready }: Pick<HarnessHome, "ready">) {
  const environments = yield* Environments;
  return Effect.fnUntraced(
    function* (place: HarnessPlace) {
      const { folder, program } = yield* Effect.catchTag(ready(place), ["EnvironmentUnavailable", "SetupFailed"], away);
      return yield* startAcp(place, {
        argv: [program, "acp", "--disable-telemetry"],
        cwd: `${folder}/work`,
        env: variablesOf(folder),
        on: () => {},
      });
    },
    Effect.provideService(Environments, environments),
  );
});

export const makeOpenRun = Effect.fnUntraced(function* ({
  home: { ready, printed },
  placed,
}: {
  readonly home: HarnessHome;
  readonly placed: (harness: string) => Effect.Effect<HarnessPlace, Unreached>;
}) {
  const environments = yield* Environments;
  const openRun: OpenRun = Effect.fnUntraced(
    function* ({ harness, session, there, instructions, listed, fitting, call, on }) {
      const place = yield* placed(harness);
      const { folder, program } = yield* Effect.catchTag(ready(place), ["EnvironmentUnavailable", "SetupFailed"], away);
      const directory = directoryOf(folder, session);
      if (instructions !== undefined) {
        const { exitCode, troubles } = yield* Effect.catchTag(
          printed(place, configure(folder, session), {}, `${instructions}\n\n${ELSEWHERE}\n`),
          "EnvironmentUnavailable",
          away,
        );
        if (exitCode !== 0) {
          return yield* new Unreached({ reason: `What Antigravity needs could not be written: ${troubles}` });
        }
      }
      const tools = yield* makeHarnessTools({
        program: "Antigravity",
        environment: place.environment,
        directory,
        tools: listed,
        fitting,
        call,
        // Else its model would be told only that there are tools, and to read of them in a file.
        meta: { "antigravity/alwaysLoad": true },
      }).pipe(Effect.catchTag("EnvironmentUnavailable", away));

      const before: Array<Update> = [];
      let isTakenUp = there === undefined;
      const acp = yield* startAcp(place, {
        argv: [program, "acp", "--disable-telemetry", "--agent", agentOf(session)],
        cwd: directory,
        env: { ...variablesOf(folder), [FOLDER]: directory },
        on: (update) => {
          if (isTakenUp) {
            on(update);
          } else {
            before.push(update);
          }
        },
      });
      const opened = yield* acp
        .ask(there === undefined ? "session/new" : "session/load", {
          cwd: directory,
          mcpServers: [],
          ...(there === undefined ? {} : { sessionId: there }),
        })
        .pipe(
          Effect.flatMap(decodeNamed),
          Effect.catchTags({
            AcpFailed: (error): Effect.Effect<never, Unreached | ConversationGone> =>
              isGone(error)
                ? Effect.fail(new ConversationGone({}))
                : Effect.fail(
                    new Unreached({
                      reason: isSignedOut(error)
                        ? `Antigravity is not signed in on ${place.environment.name}. How to sign in is in Settings, under Providers.`
                        : `Antigravity does not begin: ${error.message}`,
                    }),
                  ),
            SchemaError: () => Effect.fail(new Unreached({ reason: "Antigravity does not begin as it should." })),
          }),
        );
      isTakenUp = true;

      let chosen = "";
      return {
        ...acp,
        _tag: "Running",
        change: tools.change,
        hasTools: Effect.gen(function* () {
          const has = (yield* tools.listed) && (yield* tools.current);
          yield* Effect.sleep(TIME_TO_KNOW);
          return has;
        }),
        there: opened.sessionId,
        host: place.environment.name,
        before,
        choose: Effect.fnUntraced(function* ({ model: { id }, effort }) {
          const { name } = partsOf(id);
          const wanted = `${name} ${effort ?? ""}`;
          if (wanted === chosen) {
            return;
          }
          // The model first: with it comes the effort that is usual for it.
          for (const [configId, value] of [["model", name], ...(effort === null ? [] : [["thought_level", effort]])]) {
            yield* acp.ask("session/set_config_option", { sessionId: opened.sessionId, configId, value });
          }
          chosen = wanted;
        }),
      } satisfies Run;
    },
    Effect.provideService(Environments, environments),
  );
  return openRun;
});
