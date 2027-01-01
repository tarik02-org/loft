import * as NodeServices from "@effect/platform-node/NodeServices";
import { WEB_FOLDER } from "@loft/domain/PluginBuild";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { codeOf, pluginFile, TIDES } from "./support/kits/pluginFiles.ts";
import { makePluginsHere } from "./support/kits/pluginsHere.ts";

const notes = ServerPlugin.make({ id: "notes", name: "Notes", description: "", layer: Layer.empty });
/** One of Loft's own that gives something to another one. */
class Word extends Context.Service<Word, { readonly text: string }>()("word/Word") {}
const word = ServerPlugin.make({
  id: "word",
  name: "Word",
  description: "",
  gives: [Word],
  layer: Layer.succeed(Word, { text: "Loft's own" }),
});
const said: Array<string> = [];
const listener = ServerPlugin.make({
  id: "listener",
  name: "Listener",
  description: "",
  uses: [Word],
  layer: Layer.effectDiscard(Effect.map(Word, ({ text }) => void said.push(text))),
});
/** Another build of the first, which knows nothing of the class above. */
const wordFile = (more: Parameters<typeof pluginFile>[0] = {}) =>
  pluginFile({
    id: word.id,
    version: "2.0.0",
    code: `
      import * as Context from "effect/Context";
      import * as Layer from "effect/Layer";
      import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
      class Word extends Context.Service()("word/Word") {}
      const layer = Layer.succeed(Word, { text: "another's" });
      export default ServerPlugin.make({ id: "word", name: "Word", description: "", gives: [Word], layer });
    `,
    ...more,
  });
const broken = codeOf('Layer.effectDiscard(Effect.die(new Error("no water")))');

layer(NodeServices.layer)("a plugin that did not come with Loft", (it) => {
  it.effect("runs, also after a restart, and the next version takes its place", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const first = yield* start([notes]);
      yield* first.add(yield* pluginFile());
      const one = yield* first.info("tides");
      yield* first.add(yield* pluginFile({ version: "1.1.0", code: codeOf("Layer.empty", "By the moon.") }));
      const next = yield* first.info("tides");
      yield* first.stop;
      const second = yield* start([notes]);
      expect(one).toMatchObject({ version: "1.0.0", signer: null, state: { _tag: "Running" } });
      expect(next).toMatchObject({ version: "1.1.0", description: "By the moon.", state: { _tag: "Running" } });
      expect(yield* second.info("tides")).toMatchObject({ version: "1.1.0", state: { _tag: "Running" } });
      expect(yield* second.info("notes")).toMatchObject({ state: { _tag: "Running" } });
    }),
  );

  it.effect("applies the cached build on the next look if reading its source failed", () =>
    Effect.gen(function* () {
      const { start, store } = yield* makePluginsHere;
      let failed = false;
      const found = Effect.suspend(() => (failed ? Effect.die(new Error("unavailable")) : store.found));
      const { add, plugins, info } = yield* start([], { store: { ...store, found } });
      yield* add(yield* pluginFile());

      failed = true;
      const update = yield* Effect.exit(
        add(yield* pluginFile({ version: "2.0.0", code: codeOf("Layer.empty", "New code") })),
      );
      expect(update._tag).toBe("Failure");
      expect(yield* info("tides")).toMatchObject({ version: "1.0.0", description: "" });

      failed = false;
      yield* plugins.turn(TIDES, true);
      expect(yield* info("tides")).toMatchObject({
        version: "2.0.0",
        description: "New code",
        state: { _tag: "Running" },
      });
    }),
  );

  it.effect("goes back to the version that works if a new one does not start, however many do not", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const { add, info } = yield* start();
      yield* add(yield* pluginFile());
      const states = [];
      for (const version of ["2.0.0", "2.0.1", "2.0.2"]) {
        yield* add(yield* pluginFile({ version, code: broken }));
        states.push(yield* info("tides"));
      }
      yield* add(yield* pluginFile({ version: "2.1.0" }));
      const mended = yield* info("tides");
      expect(states).toMatchObject(
        ["2.0.0", "2.0.1", "2.0.2"].map((version) => ({
          version: "1.0.0",
          state: { _tag: "Running" },
          failed: { version, detail: "no water" },
        })),
      );
      expect(mended).toMatchObject({ version: "2.1.0", state: { _tag: "Running" } });
      expect(mended?.failed).toBeUndefined();
    }),
  );

  it.effect("is not loaded if it is no whole plugin or another one, as that would break those beside it", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const { add, info } = yield* start();
      yield* add(yield* pluginFile());
      yield* add(yield* pluginFile({ version: "1.0.1", code: "export default { id: 'tides', needs: null };" }));
      const hollow = yield* info("tides");
      yield* add(yield* pluginFile({ version: "1.0.2", code: codeOf().replace('id: "tides"', 'id: "winds"') }));
      const posing = yield* info("tides");
      expect(hollow).toMatchObject({ version: "1.0.0", failed: { version: "1.0.1" } });
      expect(hollow?.failed?.detail).toContain("no whole plugin");
      expect(posing).toMatchObject({ version: "1.0.0", failed: { version: "1.0.2" } });
      expect(posing?.failed?.detail).toContain("Its code is winds");
    }),
  );

  it.effect("is not taken for another Loft, or if it is none, and nothing runs", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const { plugins, infos } = yield* start([notes]);
      const code = "throw new Error('nobody runs this');";
      const files = [yield* pluginFile({ contract: CONTRACT_VERSION + 1, code }), new TextEncoder().encode("no zip")];
      const refused = yield* Effect.forEach(files, (file) => Effect.flip(plugins.open(file)));
      expect(refused).toMatchObject([
        { reason: { _tag: "Invalid" }, detail: expect.stringContaining(`Built for contract ${CONTRACT_VERSION + 1}`) },
        { reason: { _tag: "Invalid" }, detail: "This isn't a plugin file" },
      ]);
      expect((yield* infos).map(({ id }) => id)).toEqual(["notes"]);
    }),
  );

  it.effect(
    "takes the place of one that came with Loft, also after a restart, and gives it back once it is removed",
    () =>
      Effect.gen(function* () {
        const { start } = yield* makePluginsHere;
        const first = yield* start([word, listener]);
        const heard = Effect.sync(() => said.at(-1));
        expect(yield* heard).toBe("Loft's own");
        yield* first.add(yield* wordFile());
        expect(yield* first.info("word")).toMatchObject({
          version: "2.0.0",
          inPlaceOf: "Word",
          state: { _tag: "Running" },
        });
        // Its code has a tag of its own with the same key, and whoever uses that has started anew.
        expect(yield* heard).toBe("another's");
        yield* first.stop;
        const second = yield* start([word, listener]);
        expect((yield* second.infos).map(({ id }) => id).toSorted()).toEqual(["listener", "word"]);
        expect(yield* heard).toBe("another's");
        yield* second.plugins.remove(word.id);
        expect(yield* heard).toBe("Loft's own");
        const back = yield* second.info("word");
        expect(back).toMatchObject({ state: { _tag: "Running" } });
        expect(back?.version).toBeUndefined();
        expect(back?.inPlaceOf).toBeUndefined();
      }),
  );

  it.effect("leaves the place to the one that came with Loft if it does not start or was built for another Loft", () =>
    Effect.gen(function* () {
      const { start, store } = yield* makePluginsHere;
      const { add, info } = yield* start([word, listener]);
      yield* add(yield* wordFile({ version: "2.0.1", code: broken.replace('id: "tides"', 'id: "word"') }));
      expect(yield* info("word")).toMatchObject({
        state: { _tag: "Running" },
        failed: { version: "2.0.1", detail: "no water" },
      });
      expect((yield* info("listener"))?.state).toEqual({ _tag: "Running" });
      expect(said.at(-1)).toBe("Loft's own");
      const other = { contract: CONTRACT_VERSION + 1, version: "3.0.0" };
      const manifest = { id: word.id, name: "Word", description: "", needs: [], ...other };
      yield* store.putBuild("3", manifest, yield* wordFile(other), null);
      const { info: later } = yield* start([word, listener]);
      expect(yield* later("word")).toMatchObject({ state: { _tag: "Running" }, failed: { version: "3.0.0" } });
    }),
  );

  it.effect("gives the place back once Loft comes with a newer one, unless it is to be kept", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const as = (LOFT_VERSION: string) => start([word], { variables: { LOFT_VERSION } });
      const first = yield* as("2.0.0");
      yield* first.add(yield* wordFile({ version: "2.0.0" }));
      const same = yield* first.info("word");
      yield* first.stop;
      const { plugins, add, info } = yield* as("2.0.1");
      const passed = yield* info("word");
      yield* plugins.keep(word.id, true);
      const kept = yield* info("word");
      yield* plugins.keep(word.id, false);
      const again = yield* info("word");
      yield* plugins.remove(word.id);
      // Nobody puts an older one in for it to be gone at once.
      yield* add(yield* wordFile({ version: "1.0.0" }));
      const older = yield* info("word");
      expect(same).toMatchObject({ version: "2.0.0", inPlaceOf: "Word" });
      expect(same?.isKept).toBeUndefined();
      expect([passed?.version, passed?.state, again?.version]).toEqual([undefined, { _tag: "Running" }, undefined]);
      expect(kept).toMatchObject({ version: "2.0.0", isKept: true, state: { _tag: "Running" } });
      expect(older).toMatchObject({ version: "1.0.0", isKept: true, state: { _tag: "Running" } });
    }),
  );

  it.effect("goes once it is removed, and comes back turned on", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const { plugins, add, info } = yield* start();
      yield* add(yield* pluginFile());
      yield* plugins.turn(TIDES, false);
      const off = yield* info("tides");
      yield* plugins.remove(TIDES);
      const gone = [yield* info("tides"), (yield* Effect.flip(plugins.remove(TIDES)))._tag];
      yield* add(yield* pluginFile({ version: "1.0.1" }));
      expect(off).toMatchObject({ state: { _tag: "Off" } });
      expect(gone).toEqual([undefined, "NotFound"]);
      expect(yield* info("tides")).toMatchObject({ version: "1.0.1", state: { _tag: "Running" } });
    }),
  );

  it.effect("has its half in the app under the names of its files, as long as it runs", () =>
    Effect.gen(function* () {
      const { start } = yield* makePluginsHere;
      const { plugins, add, info } = yield* start();
      const name = "tides-plugin-abcd1234.js";
      yield* add(yield* pluginFile({ app: { web: [name] }, more: { [`${WEB_FOLDER}${name}`]: "the app's half" } }));
      const at = (yield* info("tides"))?.app;
      const running = yield* plugins.halves;
      yield* add(yield* pluginFile({ version: "1.0.1" }));
      const half = yield* plugins.partOf(name);
      expect(at).toBe(`/assets/${name}`);
      expect(running).toMatchObject([{ id: "tides", first: [name] }]);
      expect(half && new TextDecoder().decode(half)).toBe("the app's half");
      expect((yield* info("tides"))?.app).toBeUndefined();
      expect(yield* plugins.halves).toEqual([]);
      expect(yield* plugins.partOf("tides-other-abcd1234.js")).toBeUndefined();
    }),
  );
});
