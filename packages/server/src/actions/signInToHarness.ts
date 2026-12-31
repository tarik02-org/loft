import { NotFound } from "@loft/domain/error";
import type { Harness } from "@loft/domain/Harness";
import { TerminalId } from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { idFrom } from "../idFrom.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { Terminals } from "../terminals/Terminals.ts";

const find = Effect.fnUntraced(function* (name: string) {
  return (yield* (yield* Harnesses).list).find((one) => one.name === name);
});

/** It has one at a time, so that who comes back finds it: a phone may load the page anew while they are in the browser. */
const terminalOf = ({ name, environmentId }: Pick<Harness, "name" | "environmentId">) =>
  Effect.map(idFrom(`sign-in ${environmentId} ${name}`), (id) => TerminalId.make(id));

/** Runs the line that signs in to a program, in a terminal on its host that only the person has. */
export const signInToHarness = Effect.fn("signInToHarness")(function* (name: string) {
  const terminals = yield* Terminals;
  const one = yield* find(name);
  if (one === undefined || one.environmentId === null || one.signIn === null) {
    return yield* new NotFound({ entity: "Provider", id: name });
  }
  const environment = yield* (yield* Catalog).environment(one.environmentId);
  const id = yield* terminalOf(one);
  if ((yield* terminals.own(id))?.state !== "running") {
    yield* terminals.closeOwn(id);
    yield* terminals.openOwn({ id, title: `Sign in to ${name}`, command: one.signIn, environment });
  }
  return id;
});

export const endSignInToHarness = Effect.fn("endSignInToHarness")(function* (name: string) {
  const one = yield* find(name);
  if (one !== undefined) {
    yield* (yield* Terminals).closeOwn(yield* terminalOf(one));
  }
});
