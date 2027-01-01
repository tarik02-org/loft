// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { FORGE_ADDRESS, fakeForgePlugin } from "@loft/plugin-coding/testing/fakeForge";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { codingApp, working } from "./support/kits/forgeKit.ts";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { outcomeIn, say } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

// The whole way from a question at a terminal to the agent: which plugin has something for a login is known only in a
// whole Loft. What is taken for a question is in `questionsAtTerminals.test.ts`.

const leaping = makeLeapingClock({ from: 11_000 });
layer(LoftTest({ plugins: [codingPlugin, fakeForgePlugin, codingApp.plugin], clock: leaping.clock }), {
  excludeTestServices: true,
  timeout: "1 minute",
})("a login that Git wants from a script", (it) => {
  it.effect.each([
    ["with the tools for a host where the thread has an account", FORGE_ADDRESS, "`repos__pull`"],
    ["with what else there is for another", "https://other.example", "Loft has no account for that"],
  ] as const)("is told of %s, and answered by the person", ([, address, advice]) =>
    Effect.gen(function* () {
      const { id } = yield* working();
      const threads = yield* Threads;
      const terminals = yield* Terminals;
      const command = `printf '%s' "Username for '${address}': "; read -r word </dev/tty; echo "\${#word} letters"`;
      const code = `return (await tools.bash(${JSON.stringify({ command })})).output;`;
      const waited = yield* Effect.forkChild(say(id, call("codemode", { code })));
      // A script that has called nothing yet is ended once a minute passes.
      yield* terminals.commands({ id }).pipe(
        Effect.flatMap(Effect.forEach((one) => terminals.text(one.id))),
        waitUntil("the question", (all) => all.join("").includes("Username for")),
      );
      yield* Effect.andThen(leaping.passNext("15 seconds"), threads.get(id)).pipe(
        waitUntil("the thread to need the person", ({ leftCalls = [] }) =>
          leftCalls.some(({ needsPerson }) => needsPerson),
        ),
        // One that ends at once asks nothing, and says why.
        Effect.raceFirst(
          Effect.flatMap(Fiber.join(waited), (items) => {
            const { left, text = "nothing" } = resultOf(items) ?? {};
            return left === "goesOn" ? Effect.never : Effect.die(new Error(`It came to ${text}`));
          }),
        ),
      );
      const told = resultOf(yield* Fiber.join(waited));
      const [terminal] = yield* terminals.commands({ id });
      yield* terminals.write((yield* Effect.fromNullishOr(terminal)).id, { _tag: "Input", data: "ghp_mine\r" });
      const outcome = yield* outcomeIn(id);
      const after = yield* threads.get(id);
      expect(told).toMatchObject({ name: "codemode", left: "goesOn", isError: false });
      expect(told?.text).toContain(advice);
      expect(told?.text.endsWith(`\nUsername for '${address}':`)).toBe(true);
      expect(outcome).toMatchObject({ state: "done", text: expect.stringContaining("8 letters") });
      expect(JSON.stringify(yield* itemsOf(id))).not.toContain("ghp_mine");
      expect(after.leftCalls ?? []).toEqual([]);
    }),
  );

  it.effect("ends at once where the thread has an account, and tells which tools to use", () =>
    Effect.gen(function* () {
      const { id } = yield* working();
      const command = `unset GIT_ASKPASS SSH_ASKPASS; echo 'url=${FORGE_ADDRESS}/acme/app' | HOME=$PWD GIT_CONFIG_NOSYSTEM=1 git credential fill; echo "went on"`;
      const code = `return (await tools.bash(${JSON.stringify({ command })})).output;`;
      const { left, text } = resultOf(yield* say(id, call("codemode", { code }))) ?? {};
      expect(left).toBeUndefined();
      expect(text).toMatch(/signed in as loft on forge\.example.*`repos__pull`[^]*went on/);
    }),
  );
});
