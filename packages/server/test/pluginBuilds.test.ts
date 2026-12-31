// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Plugins } from "../src/plugins/Plugins.ts";
import { built } from "./support/kits/builtApart.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

const LAUNCHES = PluginId.make("launches");

const add = Effect.fnUntraced(function* (file: Uint8Array) {
  const plugins = yield* Plugins;
  yield* plugins.take((yield* plugins.open(file)).hash, { isPerson: true });
});
const noted = Effect.gen(function* () {
  const { id } = yield* thread();
  const result = resultOf(yield* say(id, call("launches__note", { pad: "Pad 2", wind: 4.5 })));
  return result?.text;
});

// What only an agent, a database and a real build show together. Which version runs is in `pluginVersions.test.ts`.
layer(LoftThatStops({ plugins: [] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "gives agents the tools of a plugin that was built apart, and keeps what it knows from version to version",
    () =>
      Effect.gen(function* () {
        const [first, next] = yield* Effect.all(
          [built("1.0.0"), built("1.1.0", (code) => code.replace("Noted.", "Written down."))],
          { concurrency: 2 },
        );
        const said = yield* onServer(
          Effect.gen(function* () {
            yield* add(first.file);
            const one = yield* noted;
            yield* add(next.file);
            return [one, yield* noted];
          }),
        );
        yield* restart({ plugins: [] });
        const after = yield* onServer(noted);
        yield* onServer(Effect.flatMap(Plugins, (plugins) => plugins.remove(LAUNCHES)));
        yield* onServer(add(first.file));
        expect(said).toEqual(["Noted. Pad 2 has 1 by now.", "Written down. Pad 2 has 2 by now."]);
        expect(after).toBe("Written down. Pad 2 has 3 by now.");
        expect(yield* onServer(noted)).toBe("Noted. Pad 2 has 4 by now.");
      }),
  );
});
