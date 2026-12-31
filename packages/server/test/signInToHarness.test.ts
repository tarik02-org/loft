import type { Harness } from "@loft/domain/Harness";
import { HarnessKindId } from "@loft/domain/Harness";
import { ProviderName } from "@loft/domain/Provider";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { endSignInToHarness, signInToHarness } from "../src/actions/signInToHarness.ts";
import { Harnesses } from "../src/providers/Harnesses.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { localHere, TerminalsHere } from "./support/kits/terminalsHere.ts";

const NAME = ProviderName.make("rowing");

/** A stand-in that says which account the shell gave it. */
const placed = Layer.unwrap(
  Effect.gen(function* () {
    const { id, cwd } = yield* localHere;
    const fs = yield* FileSystem.FileSystem;
    const program = `${cwd}/oars`;
    yield* fs.writeFileString(
      program,
      `#!/bin/sh
printf 'ran %s with %s and %s\\n' "$1" "$HOME" "$OARS_CONFIG"
`,
    );
    yield* fs.chmod(program, 0o700);
    const harness: Harness = {
      name: NAME,
      kind: HarnessKindId.make("oars"),
      environmentId: id,
      folder: cwd,
      program,
      repository: null,
      state: { _tag: "SignedOut", version: "2.1.0" },
      models: [],
      hasPlugin: true,
    };
    return Layer.mock(Harnesses, {
      list: Effect.succeed([harness]),
      shell: () => Effect.succeed({ environmentId: id, program, env: { HOME: cwd, OARS_CONFIG: "~/rower's kit" } }),
    });
  }),
);

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("signing in to a program", (it) => {
  it.effect("waits for input in the configured shell, resumes it and forgets it on close", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const prints = (id: Effect.Success<ReturnType<typeof signInToHarness>>, words: string) =>
        terminals.text(id).pipe(waitUntil(words, (all) => all.includes(words)));
      const id = yield* signInToHarness(NAME);
      yield* terminals.text(id).pipe(waitUntil("the shell prompt", (text) => text.length > 0));
      const [harness] = yield* (yield* Harnesses).list;
      expect(yield* signInToHarness(NAME)).toBe(id);
      expect(yield* Effect.flip(terminals.get(id))).toMatchObject({ _tag: "NotFound" });
      yield* terminals.write(id, { _tag: "Input", data: "oars status\r" });
      const output = yield* prints(id, "ran status with");
      expect(output).not.toContain("ran login");
      expect(output).toContain(`ran status with ${harness?.folder} and /`);
      expect(output).toContain("/rower's kit");
      yield* terminals.write(id, { _tag: "Input", data: "oars login; exit\r" });
      yield* prints(id, "ran login with");
      yield* terminals.own(id).pipe(waitUntil("its end", (now) => now?.state === "exited"));
      const next = yield* signInToHarness(NAME);
      yield* terminals.text(next).pipe(waitUntil("the new shell prompt", (text) => text.length > 0));
      yield* terminals.write(next, { _tag: "Input", data: "oars status\r" });
      expect(yield* prints(next, "ran status with")).not.toContain("ran login");

      yield* endSignInToHarness(NAME);
      expect([yield* terminals.own(next), yield* terminals.text(next)]).toEqual([undefined, ""]);
    }).pipe(Effect.provide(placed)),
  );
});
