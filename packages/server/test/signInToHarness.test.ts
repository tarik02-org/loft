import type { Harness } from "@loft/domain/Harness";
import { HarnessKindId } from "@loft/domain/Harness";
import { ProviderName } from "@loft/domain/Provider";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { endSignInToHarness, signInToHarness } from "../src/actions/signInToHarness.ts";
import { Harnesses } from "../src/providers/Harnesses.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { localHere, TerminalsHere } from "./support/kits/terminalsHere.ts";

const NAME = ProviderName.make("rowing");

/** A program on this computer that asks for a code, and counts how often it was begun. */
const placed = Layer.unwrap(
  Effect.gen(function* () {
    const { id, cwd } = yield* localHere;
    const harness: Harness = {
      name: NAME,
      kind: HarnessKindId.make("oars"),
      environmentId: id,
      folder: "~/rowing",
      program: null,
      repository: null,
      state: { _tag: "SignedOut", version: "2.1.0" },
      models: [],
      signIn: `echo begun >> ${cwd}/log; echo "time $(wc -l < ${cwd}/log)"; read -r -p "Code: " code; echo "got $code"`,
    };
    return Layer.mock(Harnesses, { list: Effect.succeed([harness]) });
  }),
);

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("signing in to a program", (it) => {
  it.effect("goes on in the same terminal until that ends, and leaves nothing of it for anybody", () =>
    Effect.gen(function* () {
      const terminals = yield* Terminals;
      const prints = (id: Effect.Success<ReturnType<typeof signInToHarness>>, words: string) =>
        terminals.text(id).pipe(waitUntil(words, (all) => all.includes(words)));
      const id = yield* signInToHarness(NAME);
      yield* prints(id, "Code: ");
      expect(yield* signInToHarness(NAME)).toBe(id);
      expect(yield* prints(id, "Code: ")).toContain("time 1");
      expect(yield* Effect.flip(terminals.get(id))).toMatchObject({ _tag: "NotFound" });

      yield* terminals.write(id, { _tag: "Input", data: "plums\r" });
      yield* prints(id, "got plums");
      yield* terminals.own(id).pipe(waitUntil("its end", (now) => now?.state === "exited"));
      const next = yield* signInToHarness(NAME);
      expect(yield* prints(next, "Code: ")).toMatch(/^time 2/);

      yield* endSignInToHarness(NAME);
      expect([yield* terminals.own(next), yield* terminals.text(next)]).toEqual([undefined, ""]);
    }).pipe(Effect.provide(placed)),
  );
});
