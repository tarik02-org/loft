import type * as Environment from "@loft/domain/Environment";
import { showHidden } from "@loft/domain/hiddenText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { hasKey, lineToFind } from "../credentials/sopsFile.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";

/** A person waits for the question meanwhile, and a file that is not found by then is said to be unknown. */
const PATIENCE = Duration.seconds(5);
const LONGEST_FILE = 4 * 1024 * 1024;
/** Copies of a file have the same key. */
const MOST_FILES = 20;
/** Places beside its folder that a command names. */
const MOST_PLACES = 8;
const LEFT_OUT = ["--exclude-dir=.git", "--exclude-dir=node_modules"];

interface SopsFile {
  /** From the folder of the command, or from where the command names it. */
  readonly name: string;
  readonly text: string;
}

/** Paths in a command that are not below its folder: `cd /srv/app && sops …`. */
export const placesIn = (command: string): ReadonlyArray<string> => [
  ...new Set(
    command
      .replaceAll(/\$(?:HOME|\{HOME\})\//g, "~/")
      .split(/[\s'"`;|&()<>=]+/)
      .filter((word) => /^(?:\/|~\/|\.\.(?:\/|$))./.test(word)),
  ),
];

/** Finds the files in reach of a command that have a key in them, as nothing tells which one `sops` was started with. */
export const makeSopsSearch = Effect.fn("makeSopsSearch")(function* () {
  const programs = yield* EnvironmentPrograms;

  const search = Effect.fnUntraced(function* (
    environment: Environment.Environment,
    encrypted: string,
    line: string,
    /** The folder to look from, with what goes before the names of files there. */
    { cwd, shown, places }: { readonly cwd: string; readonly shown: string; readonly places: ReadonlyArray<string> },
  ) {
    const found = yield* programs.print(environment, ["grep", "-rlsF", ...LEFT_OUT, "-e", line, "--", ...places], {
      cwd,
      timeout: PATIENCE,
      maxSize: 64 * 1024,
    });
    const paths = found.text.split("\n").filter((path) => path !== "");
    const files = yield* Effect.forEach(
      paths.slice(0, MOST_FILES),
      (path) =>
        Effect.map(
          programs.print(environment, ["cat", "--", path], { cwd, timeout: PATIENCE, maxSize: LONGEST_FILE }),
          ({ text }) => ({ name: showHidden(`${shown}${path.replace(/^\.\//, "")}`), text }),
        ),
      { concurrency: 4 },
    );
    return files.filter(({ text }) => hasKey(text, encrypted));
  });

  return Effect.fnUntraced(function* (
    environment: Environment.Environment,
    { cwd, command }: { readonly cwd: string; readonly command: string },
    encrypted: string,
  ) {
    const line = lineToFind(encrypted);
    if (line === undefined) {
      return [];
    }
    const named = placesIn(command).slice(0, MOST_PLACES);
    const atHome = named.flatMap((place) => (place.startsWith("~/") ? [place.slice(2)] : []));
    const others = named.filter((place) => !place.startsWith("~/"));
    const all = yield* Effect.forEach(
      [
        { cwd, shown: "", places: ["."] },
        ...(others.length === 0 ? [] : [{ cwd, shown: "", places: others }]),
        ...(atHome.length === 0 ? [] : [{ cwd: ".", shown: "~/", places: atHome }]),
      ],
      (place) =>
        search(environment, encrypted, line, place).pipe(
          // The person is told that it was not found, and decides by the command.
          Effect.orElseSucceed((): ReadonlyArray<SopsFile> => []),
        ),
      { concurrency: "unbounded" },
    );
    return all.flat();
  });
});
