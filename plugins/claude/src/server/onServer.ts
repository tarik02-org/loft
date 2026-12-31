import type { ModelProvider } from "@loft/plugin/server/Models";
import { MODEL_GONE } from "@loft/engine/Engine";
import { findModel, openedHeaders, openedKey } from "@loft/plugin/server/Models";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { Place, Reached } from "./Place.ts";
import { Unreached } from "./Place.ts";
import { environmentOf } from "./isolation.ts";
import type { Launch } from "./isolation.ts";
import { FOLDER, kill, ownPid, projectOf } from "./processes.ts";

/** The folders of one program, all empty as it starts. */
interface Home {
  readonly path: string;
  readonly config: string;
  readonly empty: string;
  readonly temporary: string;
}

const makeHome = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: `${FOLDER}${ownPid}-` });
  const home: Home = {
    path: path.join(root, "home"),
    config: path.join(root, "config"),
    empty: path.join(root, "empty"),
    temporary: path.join(root, "tmp"),
  };
  yield* Effect.forEach(Object.values(home), (folder) => fs.makeDirectory(folder), { discard: true });
  return home;
}, Effect.orDie);

/** With it the program leaves its own prompt out, but for a line, and does not say where it runs. */
const withoutOwnPrompt = ({ own }: Launch): Readonly<Record<string, string>> =>
  own.prompt === "claudeCode" ? {} : { CLAUDE_CODE_SIMPLE: "1" };

/** The folders that it knows of are its own, and it has the key of the provider alone. */
const ownVariables = (
  home: Home,
  provider: Pick<ModelProvider, "headers" | "key">,
  baseUrl: string,
  wall: string,
): Readonly<Record<string, string>> => ({
  // It would ask the keychain of the server's user by a command, and finds none.
  PATH: home.empty,
  HOME: home.path,
  TMPDIR: home.temporary,
  // It writes images there, and would do so beside those of the user's own sessions.
  CLAUDE_CODE_TMPDIR: home.temporary,
  // Without it the SDK would take the settings and the sign-in of the server's user.
  CLAUDE_CONFIG_DIR: home.config,
  CLAUDE_CODE_PROJECT_DIR_NAME: projectOf(ownPid),
  ANTHROPIC_BASE_URL: baseUrl,
  ANTHROPIC_API_KEY: openedKey(provider),
  ...(Object.keys(provider.headers).length === 0
    ? {}
    : {
        ANTHROPIC_CUSTOM_HEADERS: Object.entries(openedHeaders(provider))
          .map(([name, value]) => `${name}: ${value}`)
          .join("\n"),
      }),
  HTTP_PROXY: wall,
  HTTPS_PROXY: wall,
  NO_PROXY: new URL(baseUrl).hostname,
});

// The SDK takes these too, and its declarations leave them out. Tests of what goes on after a restart need them.
interface Watched {
  readonly onProcessSpawned: (pid: number) => void;
  readonly onProcessExit: () => void;
}

export interface OnServerOptions {
  /** Where the program is. Waits for one that is on its way. */
  readonly command: Effect.Effect<string, Unreached>;
  /** Where it is sent when it wants anywhere but to the provider. */
  readonly wall: string;
  /** Who runs it, by name and version, as providers are told. */
  readonly app: string;
  readonly providers: Effect.Effect<ReadonlyArray<ModelProvider>>;
}

/** Beside Loft itself, with the models of the providers that people have added. */
export const makeOnServer = Effect.fnUntraced(function* ({ command, wall, app, providers }: OnServerOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return {
    reach: Effect.fnUntraced(function* (id) {
      const found = findModel(yield* providers, id);
      // A person may have said since that it is spoken to in another way.
      if (found?.model.protocol !== "anthropic-messages") {
        return yield* new Unreached({ reason: MODEL_GONE, isUnable: false });
      }
      const program = yield* command;
      const { provider, model } = found;
      return {
        provider: provider.name,
        modelId: model.id,
        seat: Effect.fnUntraced(function* (launch, onStderr) {
          const home = yield* makeHome().pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          );
          /** Its process, for as long as it runs: after that, another one may have the ID. */
          let pid: number | undefined;
          const watched: Watched = {
            onProcessSpawned: (started) => {
              pid = started;
            },
            onProcessExit: () => {
              pid = undefined;
            },
          };
          return {
            options: {
              ...watched,
              stderr: onStderr,
              pathToClaudeCodeExecutable: program,
              env: {
                ...environmentOf(launch, app),
                ...withoutOwnPrompt(launch),
                ...ownVariables(home, provider, model.baseUrl, wall),
              },
            },
            end: Effect.sync(() => {
              if (pid !== undefined) {
                kill(pid);
              }
            }),
          };
        }),
      } satisfies Reached;
    }),
  } satisfies Pick<Place, "reach">;
});
