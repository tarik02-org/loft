import type { Connection } from "@earendil-works/pi-env";
import { BASH, NoShell, shellAt } from "@loft/domain/CommandShell";
import type { CommandShell } from "@loft/domain/CommandShell";
import type { Environment } from "@loft/domain/Environment";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import type { Opened } from "./EnvironmentConnections.ts";
import { EnvironmentShells } from "./EnvironmentShells.ts";
import { unavailable } from "./failures.ts";
import FIND from "./findShells.sh" with { type: "text" };
import { findGitBash, isThere, untilSaid } from "./gitBash.ts";
import { isFull } from "./paths.ts";
import { makeRunningPrograms } from "./runningPrograms.ts";
import { startCommand, startForPerson } from "./shellStart.ts";

/** Some that a system lists among its shells are none, and Bash does all that `sh` and `dash` do. */
const LEFT_OUT = new Set(
  "sh dash rbash rzsh true false nologin git-shell screen tmux systemd-home-fallback-shell".split(" "),
);
/** `where` finds them in `PATH`. That of PowerShell 7 may not be there, as its setup asks for it. */
const OF_WINDOWS = ["pwsh.exe", "powershell.exe", "cmd.exe"];
const POWERSHELL_7 = "C:/Program Files/PowerShell/7/pwsh.exe";
/** What stands in for Bash on Windows, the better one first. */
const IN_PLACE = ["pwsh", "powershell"];

const LOOKING = { cwd: "~", timeout: Duration.seconds(10), maxSize: 10_000 };
const NONE =
  "Commands need Bash, which comes with Git for Windows. Install it for all users from https://git-scm.com/download/win and try again";

/** One of each name, the first one. */
const shellsAt = (paths: ReadonlyArray<string>): ReadonlyArray<CommandShell> => {
  const all = new Map<string, CommandShell>();
  for (const path of paths) {
    const name = shellAt(path);
    if (!all.has(name) && !LEFT_OUT.has(name)) {
      all.set(name, { name, path });
    }
  }
  return [...all.values()];
};

const inPlace = (all: ReadonlyArray<CommandShell>) =>
  IN_PLACE.flatMap((name) => all.filter((one) => one.name === name))[0];
const bashOf = (all: ReadonlyArray<CommandShell>) => all.find(({ name }) => name === BASH);
const none = (environment: Environment) => unavailable(environment, "Unreachable", NONE);

export const makeEnvironmentShells = Effect.fn("makeEnvironmentShells")(function* () {
  const connections = yield* EnvironmentConnections;
  const programs = yield* makeRunningPrograms();
  const known = new WeakMap<Connection, ReadonlyArray<CommandShell>>();
  const news = yield* PubSub.unbounded<Environment>();

  const linesOf = (environment: Environment, opened: Opened, argv: ReadonlyArray<string>) =>
    untilSaid(programs.print(opened, environment, argv, LOOKING)).pipe(
      Effect.map(({ text }) => text.split(/\r?\n/).filter(isFull)),
      Effect.catchTag("FileFailed", () => Effect.succeed([])),
    );
  const search = Effect.fnUntraced(function* (environment: Environment, opened: Opened) {
    if (opened.os !== "windows") {
      return shellsAt(yield* linesOf(environment, opened, ["sh", "-c", FIND]));
    }
    const [bash, inPath, hasUsual] = yield* Effect.all(
      [
        findGitBash(programs, environment, opened),
        linesOf(environment, opened, ["where.exe", ...OF_WINDOWS]),
        isThere(environment, opened, POWERSHELL_7),
      ],
      { concurrency: "unbounded" },
    );
    return shellsAt([...(bash === undefined ? [] : [bash]), ...(hasUsual ? [POWERSHELL_7] : []), ...inPath]);
  });
  const look = Effect.fnUntraced(function* (environment: Environment, opened: Opened) {
    const all = yield* search(environment, opened);
    const isAgain = known.has(opened.connection);
    known.set(opened.connection, all);
    if (isAgain) {
      yield* PubSub.publish(news, environment);
    }
    return all;
  });
  const foundAt = (environment: Environment, opened: Opened) =>
    Effect.suspend(() => {
      const all = known.get(opened.connection);
      return all === undefined ? look(environment, opened) : Effect.succeed(all);
    });

  /** Once more where there is none: somebody may have installed it. */
  const bashOn = Effect.fnUntraced(function* (environment: Environment, opened: Opened) {
    const before = yield* foundAt(environment, opened);
    const all = bashOf(before) === undefined ? yield* look(environment, opened) : before;
    return { all, bash: bashOf(all) };
  });

  const found = Effect.fn("EnvironmentShells.found")(function* (environment: Environment) {
    return yield* foundAt(environment, yield* connections.opened(environment));
  });

  const newsInShells = Stream.fromPubSub(news);

  const named = Effect.fn("EnvironmentShells.named")(function* (environment: Environment, choice: string) {
    const opened = yield* connections.opened(environment);
    if (isFull(choice)) {
      const path = PosixPath.expandHome(choice, opened.personHome);
      return (yield* isThere(environment, opened, path))
        ? { name: shellAt(path), path }
        : yield* new NoShell({
            environment: environment.name,
            shell: choice,
            others: (yield* foundAt(environment, opened)).map(({ name }) => name),
          });
    }
    const wanted = shellAt(choice);
    const isIt = ({ name }: CommandShell) => name === wanted;
    const before = (yield* foundAt(environment, opened)).find(isIt);
    if (before !== undefined && (yield* isThere(environment, opened, before.path))) {
      return before;
    }
    const all = yield* look(environment, opened);
    return (
      all.find(isIt) ??
      (yield* new NoShell({
        environment: environment.name,
        shell: choice,
        others: all.map(({ name }) => name),
      }))
    );
  });

  const inPlaceOfBash = Effect.fn("EnvironmentShells.inPlaceOfBash")(function* (environment: Environment) {
    const opened = yield* connections.opened(environment);
    if (opened.os !== "windows") {
      return undefined;
    }
    const all = yield* foundAt(environment, opened);
    return bashOf(all) === undefined ? inPlace(all) : undefined;
  });

  const start: EnvironmentShells["Service"]["start"] = Effect.fnUntraced(function* (
    environment,
    opened,
    { command, shell, readsInput, tag },
  ) {
    if (!known.has(opened.connection)) {
      yield* PubSub.publish(news, environment);
    }
    if (command === null) {
      return shell === null ? undefined : startForPerson(opened.os, shell);
    }
    const whole = { command, readsInput };
    if (opened.os !== "windows") {
      return startCommand({ os: "posix", path: shell ?? undefined }, whole, tag);
    }
    if (shell !== null) {
      return startCommand({ os: "windows", path: shell }, whole, tag);
    }
    const { all, bash } = yield* bashOn(environment, opened);
    const usual = bash ?? inPlace(all) ?? (yield* none(environment));
    return startCommand({ os: "windows", path: usual.path }, whole, tag);
  });

  const startInBash = Effect.fnUntraced(function* (environment: Environment, opened: Opened, command: string) {
    const whole = { command, readsInput: true };
    if (opened.os !== "windows") {
      return startCommand({ os: "posix" }, whole, "");
    }
    const { bash } = yield* bashOn(environment, opened);
    return startCommand({ os: "windows", path: (bash ?? (yield* none(environment))).path }, whole, "");
  });

  return EnvironmentShells.of({ found, news: newsInShells, named, inPlaceOfBash, start, startInBash });
});

export const EnvironmentShellsLive = Layer.effect(EnvironmentShells, makeEnvironmentShells());
