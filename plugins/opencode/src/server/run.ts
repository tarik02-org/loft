import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import { partsOf } from "@loft/domain/Model";
import type { SessionSettings } from "@loft/engine/Engine";
import type { Answered, Tool } from "@loft/engine/Tool";
import { Environments } from "@loft/plugin/server/Environments";
import type { HarnessHome } from "@loft/plugin/server/HarnessHome";
import { makeHarnessTools, toolsThere } from "@loft/plugin/server/HarnessTools";
import type { HarnessTools, RequestId } from "@loft/plugin/server/HarnessTools";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import { inTime, LONGEST_FOR_PROGRAM, withoutTools } from "@loft/plugin/server/toolsInTime";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { Unreached } from "./HostServers.ts";
import type { HostServer, HostServers } from "./HostServers.ts";
import type { ApiFailed, Event, ModelRef } from "./api.ts";
import { SERVER } from "./messages.ts";
import { configure } from "./scripts.ts";

const NAME = "OpenCode";
const encodeConfig = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** The longest that a timer can wait, which is 24 days: a call may take as long as a person needs to allow it. */
const LONGEST_CALL = 2_147_483_647;
/** Loft has cut every answer already, to less than this in bytes and in lines. */
const LONGEST_ANSWER = 1_000_000;
const SOON = Schedule.spaced("100 millis");

const ELSEWHERE =
  "The working directory and platform that you are told of are those of an empty folder on another machine, and not where your tools work.";

/** How a session works there. The instructions are in a file beside it: in here `{file:…}` would be replaced by a file. */
const configOf = (
  directory: string,
  { compactAt, model: { window } }: SessionSettings,
  { description, times }: { readonly description: string; readonly times: number },
): string =>
  encodeConfig({
    share: "disabled",
    default_agent: SERVER,
    agent: {
      [SERVER]: {
        mode: "primary",
        description,
        prompt: "{file:./instructions.md}",
        permission: { "*": "deny", [`${SERVER}_*`]: "allow" },
      },
      // It would ask a model for one.
      title: { disable: true },
    },
    compaction: {
      auto: true,
      ...(compactAt === null || window === null ? {} : { reserved: Math.max(0, window - compactAt) }),
    },
    tool_output: { max_lines: LONGEST_ANSWER, max_bytes: LONGEST_ANSWER },
    mcp: {
      servers: {
        [SERVER]: {
          type: "local",
          command: [...toolsThere(directory)],
          // Else it first asks in a newer form, and waits for an answer.
          protocol: "legacy",
          timeout: { startup: LONGEST_FOR_PROGRAM, catalog: LONGEST_FOR_PROGRAM, execution: LONGEST_CALL },
          // One that failed stays so until it is another one.
          ...(times === 0 ? {} : { environment: { LOFT_TIMES: String(times) } }),
        },
      },
    },
  });

const told = ({ instructions }: SessionSettings): string => `${instructions}\n\n${ELSEWHERE}`;

/** A session at its server, with Loft's tools. */
export interface Run extends Pick<HarnessTools, "answerLate" | "change"> {
  readonly _tag: "Running";
  readonly server: HostServer;
  /** Its own folder there. */
  readonly directory: string;
  readonly modelOf: (settings: SessionSettings) => ModelRef;
  /** Whether the next turn goes by these settings, with all tools that there are now. */
  readonly isPrepared: (settings: SessionSettings) => boolean;
  /** Has it do so. That takes a while. */
  readonly prepare: (settings: SessionSettings) => Effect.Effect<void, ApiFailed | Unreached>;
  readonly follow: (session: string) => Effect.Effect<void>;
  /** The server does not answer any more: whoever comes next gets it anew. */
  readonly lose: Effect.Effect<void>;
}

interface RunOptions {
  readonly harness: string;
  /** Loft's name of the session. */
  readonly session: string;
  readonly listed: () => ReadonlyArray<Tool>;
  readonly call: (request: RequestId, name: string, input: unknown) => Effect.Effect<Answered>;
  readonly happened: (event: Event | undefined) => void;
}
export type OpenRun = (options: RunOptions) => Effect.Effect<Run, Unreached, Scope.Scope>;

const away = ({ message }: EnvironmentUnavailable) => new Unreached({ reason: message });

export const directoryOf = (folder: string, session: string): string => `${folder}/work/${session}`;

export const makeOpenRun = Effect.fnUntraced(function* ({
  servers,
  placed,
  printed,
}: Pick<HarnessHome, "printed"> & {
  readonly servers: HostServers;
  readonly placed: (harness: string) => Effect.Effect<HarnessPlace, Unreached>;
}) {
  const environments = yield* Environments;
  const openRun: OpenRun = Effect.fnUntraced(function* ({ harness, session, listed, call, happened }) {
    const scope = yield* Effect.scope;
    const place = yield* placed(harness);
    const server = yield* servers.of(place);
    const directory = directoryOf(server.folder, session);

    yield* printed(place, ["mkdir", "-p", directory]).pipe(Effect.mapError(away));
    const { hasListed, change, current, answerLate } = yield* makeHarnessTools({
      program: NAME,
      environment: place.environment,
      directory,
      tools: listed,
      call,
    }).pipe(Effect.provideService(Environments, environments), Effect.mapError(away));

    const textOf = (settings: SessionSettings) =>
      `${configOf(directory, settings, { description: "", times })}\n${told(settings)}`;
    /** How often it did not get the tools. */
    let times = 0;
    let prepared: string | undefined;

    /** Whether it has read how it is to work, and has the tools for that. */
    const equipped = Effect.fnUntraced(function* (settings: SessionSettings) {
      const description = `Loft ${Hash.string(textOf(settings))}`;
      const config = configOf(directory, settings, { description, times });
      const { exitCode, troubles } = yield* Effect.mapError(
        printed(place, configure(directory, config), {}, told(settings)),
        away,
      );
      if (exitCode !== 0) {
        return yield* new Unreached({ reason: `What OpenCode needs could not be written: ${troubles}` });
      }
      const has = server.api.described(directory, SERVER).pipe(
        Effect.repeat({ until: (now) => now === description, schedule: SOON }),
        // Or the first step of the agent would begin without a single one.
        Effect.andThen(
          Effect.repeat(server.api.hasToolsOf(directory, SERVER), { until: (isSo) => isSo, schedule: SOON }),
        ),
        Effect.retry({ while: ({ isLate }) => isLate === true }),
        Effect.asVoid,
      );
      if (!(yield* inTime(NAME, has))) {
        return false;
      }
      yield* hasListed() ? Effect.void : change;
      return yield* current;
    });
    return {
      _tag: "Running",
      server,
      directory,
      modelOf: ({ model: { id }, effort }) => {
        const { name } = partsOf(id);
        const at = name.indexOf("/");
        return {
          providerID: name.slice(0, at),
          id: name.slice(at + 1),
          ...(effort === null || effort === "off" ? {} : { variant: effort }),
        };
      },
      isPrepared: (settings) => prepared === textOf(settings),
      prepare: Effect.fnUntraced(function* (settings) {
        if (!(yield* equipped(settings))) {
          times += 1;
          return yield* new Unreached({ reason: withoutTools(NAME, place.environment.name) });
        }
        prepared = textOf(settings);
        return undefined;
      }),
      change: Effect.suspend(() => {
        prepared = undefined;
        return change;
      }),
      follow: (there) => Scope.provide(server.follow(there, happened), scope),
      answerLate,
      lose: server.lose,
    } satisfies Run;
  });
  return openRun;
});
