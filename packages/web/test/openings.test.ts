import { PluginId } from "@loft/domain/Plugin";
import { makeCommand } from "@loft/plugin/client/Command";
import { tabOf } from "@loft/plugin/client/Tab";
import { makeItemKind } from "@loft/plugin/ItemKind";
import { Self } from "@loft/plugin/Self";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Commands } from "@loft/plugin/web/Commands";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { makeTab, TabKinds } from "@loft/plugin/web/Tab";
import type { WebServices } from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { expect, it } from "vite-plus/test";

import { addedAt, addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { makeOpenings } from "@loft/plugin/host/openings";

const nothing = () => null;
const kind = makeItemKind({
  plugin: "notes",
  name: "note",
  version: 1,
  data: Schema.Struct({}),
  text: () => "A note",
});
const note = makeTab(tabOf({ plugin: "notes", name: "note", params: Schema.Struct({}) }), {
  render: nothing,
  Label: nothing,
});
const show = makeCommand({ plugin: "notes", name: "show", title: "Show", group: "Notes", keys: [] });

/** What there is once a plugin has added this, or nothing if it may not. */
const addedBy = (plugin: string, put: Effect.Effect<void, never, WebServices | Scope.Scope>) => {
  const added: Array<Contributed> = [];
  const openings = makeOpenings((one) => Effect.sync(() => void added.push(one)));
  const id = PluginId.make(plugin);
  const exit = Effect.runSyncExit(
    // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- the openings come as a context of any
    put.pipe(
      Effect.provideService(Self, { id, name: plugin, tell: () => Effect.void }),
      Effect.provideContext(openings),
      Effect.scoped,
      // SAFETY: that is all that `put` of an opening of the app needs.
    ) as Effect.Effect<void>,
  );
  return Exit.isSuccess(exit) ? added : undefined;
};
const named = [TabKinds.put(note), Commands.put({ command: show }), Items.put(makeItemRow(kind, nothing))];

it("lets a plugin add tabs, commands and rows of its own, and none that name another plugin", () => {
  expect(named.map((put) => addedBy("notes", put)?.length)).toEqual([1, 1, 1]);
  for (const other of ["note", "notes-more", "coding"]) {
    expect(named.map((put) => addedBy(other, put))).toEqual([undefined, undefined, undefined]);
  }
});

it("keeps the key of what a plugin has added when another plugin goes", () => {
  const [of, other] = [
    addedBy("notes", TabKinds.put(note)) ?? [],
    addedBy("before", Blocks.put({ at: "glance", body: nothing })) ?? [],
  ];
  const [alone, beside] = [of, [...other, ...of]].map((added) => addedTo(added, TabKinds).map(({ key }) => key));
  expect(beside).toEqual(alone);
  const twice = [...of, ...of];
  expect(new Set(addedTo(twice, TabKinds).map(({ key }) => key)).size).toBe(2);
});

it("has each thing where it was added, by whose it is", () => {
  const added = [
    ...(addedBy("notes", Blocks.put({ at: "project", body: nothing }, { at: "project.open", body: nothing })) ?? []),
    ...(addedBy("notes", TabKinds.put(note)) ?? []),
  ];
  expect(addedAt(added, Blocks, "project.open").map(({ plugin, thing }) => [plugin, thing.at])).toEqual([
    ["notes", "project.open"],
  ]);
  expect(addedAt(added, Blocks, "glance")).toEqual([]);
  expect(addedTo(added, TabKinds).map(({ thing }) => thing)).toEqual([note]);
});
