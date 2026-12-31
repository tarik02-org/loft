import type { Harness } from "@loft/domain/Harness";
import { TerminalId } from "@loft/domain/Terminal";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as CommandLine from "effect/process/CommandLine";

import { Catalog } from "../catalog/Catalog.ts";
import { idFrom } from "../idFrom.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { Terminals } from "../terminals/Terminals.ts";
import SHELL from "./harnessShell.sh" with { type: "text" };

const quoted = (text: string) => Result.getOrThrow(CommandLine.quote(text));
const valueOf = (text: string) =>
  text === "~" || text.startsWith("~/") ? `"$HOME"${quoted(text.slice(1))}` : quoted(text);

/** It has one at a time, so that who comes back finds it: a phone may load the page anew while they are in the browser. */
const terminalOf = (name: string, environmentId: Harness["environmentId"]) =>
  Effect.map(idFrom(`sign-in ${environmentId} ${name}`), (id) => TerminalId.make(id));

/** Opens a shell on the program's host that only the person has. */
export const signInToHarness = Effect.fn("signInToHarness")(function* (name: string) {
  const terminals = yield* Terminals;
  const { environmentId, program, env } = yield* (yield* Harnesses).shell(name);
  const environment = yield* (yield* Catalog).environment(environmentId);
  const id = yield* terminalOf(name, environmentId);
  if ((yield* terminals.own(id))?.state !== "running") {
    yield* terminals.closeOwn(id);
    // Expand every ~/ against the original home before env changes it.
    const variables = Object.entries(env).map(([key, value]) => `${key}=${valueOf(value)}`);
    const command = `set -- ${variables.join(" ")} PATH=${valueOf(PosixPath.parent(program))}:"$PATH"\n${SHELL}`;
    yield* terminals.openOwn({ id, title: `Sign in to ${name}`, command, environment });
  }
  return id;
});

export const endSignInToHarness = Effect.fn("endSignInToHarness")(function* (name: string) {
  const one = (yield* (yield* Harnesses).list).find((harness) => harness.name === name);
  if (one !== undefined) {
    yield* (yield* Terminals).closeOwn(yield* terminalOf(name, one.environmentId));
  }
});
