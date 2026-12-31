import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// The SDK starts the program itself. Here is where the program is, and what ends it.

const isWithGlibc = Schema.is(Schema.Struct({ header: Schema.Struct({ glibcVersionRuntime: Schema.String }) }));

/** The folder that `pnpm install-claude` puts the program in. */
const PROGRAM = "../../program/";

/** Where the program is that somebody has named, or installed for development, if they have. */
export const installedProgram = Effect.gen(function* () {
  const named = yield* Effect.orDie(Config.option(Config.String("LOFT_CLAUDE_PROGRAM")));
  if (Option.isSome(named)) {
    return named;
  }
  // Of a plugin that was built apart nobody knows what lies around it.
  if (!import.meta.url.endsWith(".ts")) {
    return Option.none();
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = `${process.platform}-${process.arch}`;
  const folder = yield* Effect.orDie(path.fromFileUrl(new URL(PROGRAM, import.meta.url)));
  // Only that for this system's C library is ever installed.
  const places = [platform, `${platform}-musl`].map((name) =>
    path.join(folder, "node_modules", "@anthropic-ai", `claude-agent-sdk-${name}`, "claude"),
  );
  const found = yield* Effect.filter(places, (place) => Effect.orElseSucceed(fs.exists(place), () => false));
  return Option.fromUndefinedOr(found[0]);
});

/** The name of the build that runs here. */
export const platformHere = Effect.sync(() => {
  const platform = `${process.platform}-${process.arch}`;
  // Node says which version of glibc it runs with, and there is none with musl.
  const report: unknown = process.platform === "linux" ? process.report.getReport() : undefined;
  return process.platform === "linux" && !isWithGlibc(report) ? `${platform}-musl` : platform;
});

/** Folders of programs begin with this and the ID of the server's process, so those that a killed one left are known. */
export const FOLDER = "loft-claude-";

/** What the program's copies of a session are kept under, in folders that the SDK makes. */
export const projectOf = (pid: number | string): string => `loft-${pid}`;

const signal = (pid: number, name: "SIGKILL" | 0): boolean => {
  try {
    return process.kill(pid, name);
  } catch {
    // There is none of this ID.
    return false;
  }
};

/** Whether a process of this ID runs on this machine. */
export const isRunning = (pid: number): boolean => signal(pid, 0);

/** Ends it without a word, if it still runs. */
export const kill = (pid: number): void => {
  signal(pid, "SIGKILL");
};

export const ownPid = process.pid;
