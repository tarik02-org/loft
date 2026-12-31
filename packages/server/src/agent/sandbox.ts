import type { Environment } from "@loft/domain/Environment";
import { factsOf } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { ComputerLinks } from "../environments/ComputerLinks.ts";
import type { EnvironmentPrograms, Printed } from "../environments/EnvironmentPrograms.ts";
import type { LocalSandbox } from "../environments/LocalSandbox.ts";
import type { CommandEnd } from "../scripts/commandAnswer.ts";

/** Whether what a call runs is to leave nothing behind, as its level says. */
export const InSandbox = Context.Reference("@loft/server/agent/InSandbox", { defaultValue: () => false });

const LEFT_NOTHING = "(This ran in a sandbox: without a network, and nothing that it wrote is there any more.)";
/** Has the agent know that, however the command ended: it would count on what it has written. */
export const leavingNothing = <R>(
  run: Effect.Effect<CommandEnd, Tool.ToolFailure, R>,
): Effect.Effect<CommandEnd, Tool.ToolFailure, R> =>
  run.pipe(
    Effect.map((end) => ({ ...end, note: LEFT_NOTHING })),
    Effect.mapError(
      (failure) => new Tool.ToolFailure({ ...factsOf(failure), message: `${failure.message}\n\n${LEFT_NOTHING}` }),
    ),
  );

/**
 * All of the disk can be read, and nothing written. There is no network. `/run` is empty, as programs outside listen there
 * that would do things for whoever asks, such as Docker.
 */
const CLOSED = [
  ["bwrap", "--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-net"],
  ["--unshare-cgroup-try", "--die-with-parent", "--new-session"],
  ["--ro-bind", "/", "/", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/run"],
  // Where NixOS has its programs.
  ["--ro-bind-try", "/run/current-system", "/run/current-system"],
].flat();
const TMP = "/tmp";

/**
 * What a command is run by, the better one first: in that, what is written in the folders and in `/tmp` goes into a layer
 * that is gone with the sandbox. Before 0.11 bubblewrap has none, so there the folders cannot be written, and `/tmp` is
 * empty.
 */
export const sandboxesFor = (folders: ReadonlyArray<string>): ReadonlyArray<ReadonlyArray<string>> => {
  const all = [...new Set(folders)].toSorted();
  // What is within a layer is in it already, and one on top of another does not start.
  const layers = [TMP, ...all].filter(
    (folder, _index, others) => !others.some((other) => other !== folder && PosixPath.isWithin(folder, other)),
  );
  return [
    [...CLOSED, ...[...new Set(layers)].flatMap((folder) => ["--overlay-src", folder, "--tmp-overlay", folder]), "--"],
    [
      ...CLOSED,
      "--tmpfs",
      TMP,
      ...all.flatMap((folder) => (folder === TMP ? [] : ["--ro-bind", folder, folder])),
      "--",
    ],
  ];
};

export const withoutSandbox = (name: string, why: string): Tool.ToolFailure =>
  Tool.refused(
    `Commands run in a sandbox on this level, and ${name} has none: ${why}. Look around with \`look\` and \`read\`.`,
  );

const TRYING = { cwd: "~", timeout: Duration.seconds(20), maxSize: 1000 };

type Making = Pick<EnvironmentPrograms["Service"], "print"> &
  Pick<ComputerLinks["Service"], "traceless"> & {
    readonly local?: Pick<LocalSandbox["Service"], "command"> | undefined;
  };

/** By what a command can be run there, the better one first, and why there is none if that is not installed. */
const waysIn = Effect.fnUntraced(function* (
  { traceless }: Making,
  environment: Environment,
  folders: ReadonlyArray<string>,
) {
  switch (environment.target._tag) {
    case "Computer": {
      const own = yield* traceless(environment);
      return { ways: own === undefined ? [] : [own], missing: "Loft Link cannot make one there" };
    }
    case "Made":
      return {
        ways: sandboxesFor(folders),
        missing: "its image has no bubblewrap, which the setup script of its template can install",
      };
    case "Ssh":
    case "Local":
      return { ways: sandboxesFor(folders), missing: "bubblewrap is not installed there" };
  }
});

/** The one that an environment has, or why it has none, for the agent. */
export const sandboxIn = Effect.fn("sandboxIn")(function* (
  making: Making,
  environment: Environment,
  folders: ReadonlyArray<string>,
  cwd?: string,
) {
  const none = (why: string) => withoutSandbox(environment.name, why);
  if (environment.target._tag === "Local" && making.local !== undefined) {
    const outcome = yield* making.local.command(environment, { readOnly: true, folders, cwd });
    if (outcome._tag === "Ready") {
      return outcome.argv;
    }
    if (!outcome.isMissingProgram || process.platform !== "linux") {
      return yield* none(outcome.reason);
    }
  }
  const { ways, missing } = yield* waysIn(making, environment, folders);
  let last: Printed | undefined;
  for (const sandbox of ways) {
    last = yield* making
      .print(environment, [...sandbox, "true"], TRYING)
      .pipe(Effect.catchTag("FileFailed", () => none(missing)));
    if (last.exitCode === 0) {
      return sandbox;
    }
  }
  return yield* none(last?.error.trim() ?? missing);
});
