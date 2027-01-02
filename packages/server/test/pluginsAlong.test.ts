import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import { PLUGINS, updatableId } from "@loft/domain/Updatable";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { codeOf, pluginFile, TIDES } from "./support/kits/pluginFiles.ts";
import { makePluginsHere } from "./support/kits/pluginsHere.ts";

const OURS = { releases: "mira/loft-tides" };

const notes = ServerPlugin.make({ id: "notes", name: "Notes", description: "", layer: Layer.empty });
const versioned = (version: string) => pluginFile({ ...OURS, version });

/** Lofts, one after another, each of which brings other files along. */
const makeLofts = Effect.gen(function* () {
  const { start, working } = yield* makePluginsHere;
  const fs = yield* FileSystem.FileSystem;
  const bringing = Effect.fnUntraced(function* (...files: ReadonlyArray<Uint8Array>) {
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* Effect.forEach(files, (file, at) => fs.writeFile(`${folder}/${at}.loft`, file));
    yield* fs.writeFileString(`${folder}/notes.txt`, "no plugin");
    const { plugins, updates, info, stop, giveOver } = yield* start([notes], {
      variables: { LOFT_PLUGINS_DIR: folder },
    });
    return {
      plugins,
      updates,
      tides: info("tides"),
      turn: (isOn: boolean) => plugins.turn(TIDES, isOn),
      stop,
      giveOver,
    };
  });
  return Object.assign(bringing, { working });
});

layer(NodeServices.layer)("a plugin that comes along with Loft", (it) => {
  it.effect("has a row, and is off until a person turns it on", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const { plugins, tides, turn } = yield* bringing(yield* pluginFile(OURS));
      const atFirst = yield* tides;
      const refused = yield* Effect.flip(plugins.remove(TIDES));
      yield* turn(true);
      const added = yield* tides;
      expect(atFirst).toMatchObject({ name: "Tides", version: "1.0.0", comesAlong: true, state: { _tag: "Off" } });
      expect(atFirst?.from).toBeUndefined();
      expect(refused._tag).toBe("NotFound");
      expect(added).toMatchObject({ version: "1.0.0", from: "mira/loft-tides", state: { _tag: "Running" } });
      expect(added?.signer).toEqual({ _tag: "Loft" });
      expect(added?.comesAlong).toBeUndefined();
    }),
  );

  it.effect("goes off and on again as any other, and has its row again once it was removed", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const { plugins, tides, turn } = yield* bringing(yield* pluginFile(OURS));
      yield* turn(true);
      yield* turn(false);
      const off = yield* tides;
      yield* turn(true);
      const on = yield* tides;
      yield* plugins.remove(TIDES);
      const removed = yield* tides;
      yield* turn(true);
      expect(off).toMatchObject({ state: { _tag: "Off" } });
      expect(off?.comesAlong).toBeUndefined();
      expect(on).toMatchObject({ state: { _tag: "Running" } });
      expect(removed).toMatchObject({ version: "1.0.0", comesAlong: true, state: { _tag: "Off" } });
      expect(yield* tides).toMatchObject({ state: { _tag: "Running" } });
    }),
  );

  it.effect("takes the place of one that does not fit this Loft, whatever their versions, and nobody has to ask", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const code = `import { gone } from "@loft/plugin/server/ServerPlugin";\n${codeOf()}\ngone();`;
      const first = yield* bringing(yield* pluginFile({ ...OURS, version: "1.1.0", code }));
      yield* first.turn(true);
      const stuck = yield* first.tides;
      yield* first.stop;
      const second = yield* bringing(yield* versioned("1.0.0"));
      expect(stuck).toMatchObject({ version: "1.1.0", state: { _tag: "Broken" } });
      expect(yield* second.tides).toMatchObject({ version: "1.0.0", state: { _tag: "Running" } });
    }),
  );

  it.effect("is offered once another Loft brings a newer one along, and never an older one", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const first = yield* bringing(yield* versioned("1.1.0"));
      yield* first.turn(true);
      yield* first.stop;
      const second = yield* bringing(yield* versioned("1.0.0"));
      const older = yield* second.tides;
      yield* second.stop;
      // Of several files the newest counts.
      const third = yield* bringing(yield* versioned("1.2.0"), yield* versioned("1.1.5"));
      const offered = yield* third.tides;
      yield* third.stop;
      const fourth = yield* bringing(yield* versioned("1.1.7"));
      expect(older).toMatchObject({ version: "1.1.0", state: { _tag: "Running" } });
      expect(older?.newer).toBeUndefined();
      expect(offered).toMatchObject({ version: "1.1.0", newer: { version: "1.2.0" }, from: "mira/loft-tides" });
      expect((yield* fourth.tides)?.newer?.version).toBe("1.2.0");
    }),
  );

  it.effect("is taken without asking where newer versions are taken so, but for a new major one", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const first = yield* bringing(yield* versioned("1.2.0"));
      yield* first.turn(true);
      yield* first.plugins.updateItself(TIDES, true);
      yield* first.stop;
      const second = yield* bringing(yield* versioned("1.3.0"));
      const taken = yield* second.tides;
      yield* second.stop;
      const third = yield* bringing(yield* versioned("2.0.0"));
      expect(taken).toMatchObject({ version: "1.3.0", updatesItself: true, state: { _tag: "Running" } });
      expect(taken?.newer).toBeUndefined();
      expect(yield* third.tides).toMatchObject({ version: "1.3.0", newer: { version: "2.0.0" } });
    }),
  );

  it.effect("is taken as a checkout has built it since, though its version is the same", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const first = yield* bringing(yield* pluginFile({ ...OURS, version: "0.0.0" }));
      yield* first.turn(true);
      yield* first.stop;
      const code = codeOf("Layer.empty", "Knows when it goes, too.");
      const second = yield* bringing(yield* pluginFile({ ...OURS, version: "0.0.0", code }));
      const taken = yield* second.tides;
      expect(taken).toMatchObject({ description: "Knows when it goes, too.", state: { _tag: "Running" } });
      expect(taken?.newer).toBeUndefined();
    }),
  );

  it.effect("leaves the one that runs to a server which a newer Loft takes the place of", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const old = yield* bringing(yield* versioned("1.2.0"));
      yield* old.turn(true);
      yield* old.plugins.updateItself(TIDES, true);
      const next = yield* bringing(yield* versioned("1.3.0"));
      yield* old.giveOver;
      // It still hears what a person does at the other one.
      yield* next.turn(false);
      const off = yield* old.tides.pipe(waitUntil("the plugin to be off", (one) => one?.state._tag === "Off"));
      yield* next.turn(true);
      const on = yield* old.tides.pipe(waitUntil("the plugin to run", (one) => one?.state._tag === "Running"));
      expect(yield* next.tides).toMatchObject({ version: "1.3.0", state: { _tag: "Running" } });
      expect([off?.version, on?.version]).toEqual(["1.2.0", "1.2.0"]);
    }),
  );

  it.effect("takes the place of the one that runs once no agent works with that, or as a person says so", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const here = yield* bringing(yield* versioned("1.2.0"));
      yield* here.turn(true);
      yield* here.plugins.updateItself(TIDES, true);
      /** Has it look which builds there are. */
      const look = Effect.andThen(here.plugins.turn(notes.id, false), here.tides);
      bringing.working.add(TIDES);
      yield* (yield* bringing(yield* versioned("1.3.0"))).stop;
      const atWork = yield* look;
      bringing.working.delete(TIDES);
      const atRest = yield* look;
      bringing.working.add(TIDES);
      yield* (yield* bringing(yield* versioned("1.4.0"))).stop;
      yield* here.turn(true);
      expect([atWork?.version, atRest?.version, (yield* here.tides)?.version]).toEqual(["1.2.0", "1.3.0", "1.4.0"]);
    }),
  );

  it.effect("is among the updates, and a press waits until no agent works with it", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const here = yield* bringing(yield* versioned("1.2.0"));
      yield* here.turn(true);
      yield* (yield* bringing(yield* pluginFile({ ...OURS, version: "1.3.0", more: { "CHANGELOG.md": "New tides" } })))
        .stop;
      yield* here.plugins.turn(notes.id, false);
      const id = updatableId(PLUGINS, TIDES);
      const shown = Effect.map(here.updates.now, ({ things }) => things.find((one) => one.id === id));
      expect(yield* shown).toMatchObject({ name: "Tides", version: "1.2.0", newer: "1.3.0", way: { _tag: "Press" } });
      expect((yield* shown)?.notes).toEqual({ changes: "New tides" });
      bringing.working.add(TIDES);
      yield* here.updates.start(id, { isNow: false });
      yield* shown.pipe(waitUntil("it to wait", (one) => one?.doing?._tag === "Waiting"));
      expect(yield* here.tides).toMatchObject({ version: "1.2.0" });
      yield* here.updates.start(id, { isNow: true });
      yield* here.tides.pipe(waitUntil("the newer one", (one) => one?.version === "1.3.0"));
      expect(yield* shown).toMatchObject({ version: "1.3.0", newer: null });
    }),
  );

  it.effect("is updated at one server without taking it from agents at another, which has it once they are done", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const [here, there] = [yield* bringing(yield* versioned("1.2.0")), yield* bringing(yield* versioned("1.2.0"))];
      yield* here.turn(true);
      yield* there.tides.pipe(waitUntil("it to run there too", (one) => one?.state._tag === "Running"));
      yield* (yield* bringing(yield* versioned("1.3.0"))).stop;
      yield* here.plugins.turn(notes.id, false);
      bringing.working.add(TIDES);
      yield* here.updates.start(updatableId(PLUGINS, TIDES), { isNow: true });
      yield* here.tides.pipe(waitUntil("the newer one", (one) => one?.version === "1.3.0"));
      const look = Effect.andThen(there.plugins.turn(notes.id, false), there.tides);
      expect((yield* look)?.version).toBe("1.2.0");
      bringing.working.delete(TIDES);
      expect((yield* look)?.version).toBe("1.3.0");
    }),
  );

  it.effect("has a word of its own for whether it updates by itself, which the choice for all of them sets", () =>
    Effect.gen(function* () {
      const { plugins, updates, turn, tides } = yield* (yield* makeLofts)(yield* versioned("1.2.0"));
      yield* turn(true);
      const mode = Effect.map(updates.now, ({ kinds }) => kinds.find(({ id }) => id === PLUGINS)?.mode);
      expect(yield* mode).toBe("tell");
      yield* plugins.updateItself(TIDES, true);
      expect(yield* mode).toBe("itself");
      yield* updates.say(PLUGINS, "tell");
      expect([yield* mode, (yield* tides)?.updatesItself]).toEqual(["tell", false]);
    }),
  );

  it.effect("is left out if this Loft cannot run it", () =>
    Effect.gen(function* () {
      const bringing = yield* makeLofts;
      const file = yield* pluginFile({ ...OURS, contract: CONTRACT_VERSION + 1 });
      const { tides, turn } = yield* bringing(file, new TextEncoder().encode("no zip"));
      expect(yield* tides).toBeUndefined();
      expect(yield* Effect.flip(turn(true))).toMatchObject({ _tag: "NotFound" });
    }),
  );
});
