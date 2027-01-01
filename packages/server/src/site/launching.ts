import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What the launcher and a server that it has started say to each other, as messages between processes.

/** The next version is there. This one takes nothing new, brings to its end what it has begun, and ends. */
export const GiveOver = Schema.TaggedStruct("GiveOver", {});
/**
 * What a signal says elsewhere. Windows has none between processes: there it would end the server at once, in the middle
 * of whatever it does.
 */
export const Stop = Schema.TaggedStruct("Stop", { signal: Schema.Literals(["SIGINT", "SIGTERM"]) });
export const FromServer = Schema.Union([
  /** It has started, and answers. */
  Schema.TaggedStruct("Well", {}),
  Schema.TaggedStruct("HardRestart", {}),
  /** This version is whole in the folder of versions, and is to take the place of the one that says it. */
  Schema.TaggedStruct("Start", { version: Schema.String }),
]);
export type FromServer = typeof FromServer.Type;

/** Older launchers ignore a request to start the same version. */
export const RESTARTABLE = "LOFT_RESTARTABLE";
/** Set by a launcher that knows HardRestart and was told to allow it. */
export const HARD_RESTARTABLE = "LOFT_HARD_RESTARTABLE";
/** `true` for a server that is started while the one before still works. */
export const BESIDE = "LOFT_BESIDE";
export const isBeside = Config.Boolean(BESIDE).pipe(Config.withDefault(false));
/** For a build that an agent has made: the published version that was there before, and can be started again. */
export const PUBLISHED = "LOFT_PUBLISHED";
/** What a server ends with that cannot work beside another one. */
export const NOT_ALONE = 75;

/** The folder of versions, in the data folder. */
export const VERSIONS = "versions";
/** What Node.js runs of a version. */
export const SERVER_FILE = "server/server.mjs";
/** In there, what the folder of one begins with that is not whole yet. */
export const COMING = "new-";
export const FAILED = "failed.json";
/** The last version that did not get well, why, and the last that it has said. */
export const Failed = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, why: Schema.String, log: Schema.String }),
);

const decodeFailed = Schema.decodeEffect(Failed);

export const failuresAt = (fs: FileSystem.FileSystem, file: string) => {
  const failed = Effect.option(Effect.flatMap(fs.readFileString(file), decodeFailed)).pipe(
    Effect.map(Option.getOrUndefined),
  );
  const clearFor = Effect.fnUntraced(function* (version: string) {
    if ((yield* failed)?.version === version) {
      yield* fs.remove(file, { force: true });
    }
  });
  return { failed, clearFor };
};

/** Says something to the launcher, if there is one. */
export const tellLauncher = (message: FromServer) => Effect.sync(() => void process.send?.(message));

const isStop = Schema.is(Stop);
/** From now on, what the launcher says in the place of a signal is taken for that. */
export const hearStops = Effect.sync(() => {
  process.on("message", (message: unknown) => {
    if (isStop(message)) {
      process.emit(message.signal, message.signal);
    }
  });
});

const isGiveOver = Schema.is(GiveOver);
/** Waits until the launcher says so. */
export const toGiveOver = Effect.callback<void>((resume) => {
  const hear = (message: unknown) => {
    if (isGiveOver(message)) {
      resume(Effect.void);
    }
  };
  process.on("message", hear);
  return Effect.sync(() => {
    process.removeListener("message", hear);
  });
});
