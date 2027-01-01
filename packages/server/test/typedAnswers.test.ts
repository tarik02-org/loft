// @module-tag database
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import * as Effect from "effect/Effect";
import { afterEach, expect, layer } from "@effect/vitest";

import { aPull, fakeForgePlugin, pulls, resetForge } from "@loft/plugin-coding/testing/fakeForge";
import { codingApp, working } from "./support/kits/forgeKit.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

// What a script gets of a tool that says what it answers with.

const script = (code: string) => call("codemode", { code });

afterEach(resetForge);

layer(LoftTest({ plugins: [codingPlugin, fakeForgePlugin, codingApp.plugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect(
    "gives a script a pull request as a value of the type that `api` shows, and the agent the same as JSON",
    () =>
      Effect.gen(function* () {
        const { id } = yield* working();
        pulls.set(9, aPull(9, { labels: [{ name: "tides", color: null }] }));
        const input = { pull: "acme/app#9" };
        const read = resultOf(yield* say(id, call("pulls__read", input)));
        const scripted = resultOf(
          yield* say(
            id,
            script(`
          const { title, labels, checks } = await tools.pulls__read(${JSON.stringify(input)});
          const shown = await api("pulls__read", "pulls__read_diff");
          return [title, labels[0], checks.length, /Promise<\\{ pull: string/.test(shown), /Promise<string>/.test(shown)].join(" ");
        `),
          ),
        );
        expect(scripted).toMatchObject({ isError: false, text: "Change 9 tides 0 true true" });
        expect(JSON.parse(read?.text ?? "")).toMatchObject({
          pull: "acme/app#9",
          title: "Change 9",
          labels: ["tides"],
        });
      }),
  );

  it.effect("lets a script go from what it found to what was said there, without a word to take apart", () =>
    Effect.gen(function* () {
      const said = yield* thread();
      const asks = yield* thread([], said.projectId);
      yield* say(said.id, "The periwinkle is high at noon");
      const result = resultOf(
        yield* say(
          asks.id,
          script(`
          const { threads } = await tools.search_threads({ words: "periwinkle high noon", who: "person" });
          const found = threads.find(({ thread }) => thread === "loft:thread/${said.id}");
          const { items } = await tools.read_thread({ thread: found.thread, position: found.hits[0].position, around: 0 });
          return [items.length, items[0].position === found.hits[0].position, items[0].text].join(" ");
        `),
        ),
      );
      expect(result).toMatchObject({ isError: false, text: expect.stringMatching(/^1 true .*periwinkle is high/s) });
    }),
  );
});
