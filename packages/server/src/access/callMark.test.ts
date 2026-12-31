import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { markOf } from "./callMark.ts";

it.effect("tells calls apart by all that they are made with, but the order of it and words about a command", () =>
  Effect.gen(function* () {
    const same = Effect.fnUntraced(function* (name: string, one: unknown, other: unknown) {
      return (yield* markOf(name, one)) === (yield* markOf(name, other));
    });
    const run = { command: "make", cwd: "/work" };
    expect(yield* same("write", { path: "a", content: "b" }, { content: "b", path: "a" })).toBe(true);
    expect(yield* same("write", { path: "a", content: "b" }, { path: "a", content: "c" })).toBe(false);
    expect(yield* same("deep", { a: [{ b: 1, c: 2 }] }, { a: [{ c: 2, b: 1 }] })).toBe(true);
    expect(yield* same("deep", { a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(yield* same("bash", { ...run, description: "Builds" }, { ...run, description: "Builds it" })).toBe(true);
    expect(yield* same("bash", run, { ...run, cwd: "/" })).toBe(false);
    expect(yield* same("mail", { description: "one" }, { description: "two" })).toBe(false);
    expect(yield* markOf("one", run)).not.toBe(yield* markOf("other", run));
    // Nobody is to find out by it what the secret was, and ephemeral handles must wait rather than time out.
    expect(yield* markOf("save_credential", { name: "shop", secret: "hunter2" })).toBeUndefined();
    expect(yield* markOf("save_credential", { name: "shop", secret: "loft:secret/AbCdEf012345" })).toBeUndefined();
    expect(
      yield* markOf("bash", { command: "curl", credentials: { TOKEN: "loft:secret/AbCdEf012345" } }),
    ).toBeUndefined();
  }).pipe(Effect.provide(NodeCrypto.layer)),
);
