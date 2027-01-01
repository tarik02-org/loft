import { isOwnName } from "@loft/domain/McpServer";
import type { PluginId, PluginItemKind } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { pluginOfKind } from "@loft/domain/Storage";
import type { StorageKindId, StoragePlace } from "@loft/domain/Storage";
import type { PluginItem, Thread, ThreadId } from "@loft/domain/Thread";
import { makeAdded } from "@loft/plugin/Opening";
import type { PluginBelongings } from "@loft/plugin/server/Belongings";
import type { PluginItems, Reading } from "@loft/plugin/server/Items";
import type { NotificationChannel } from "@loft/plugin/server/NotificationChannels";
import type { KnownOutcomes } from "@loft/plugin/server/Outcomes";
import type { FollowsSplit, Split } from "@loft/plugin/server/ProjectSplits";
import type { Rest } from "@loft/plugin/server/Rests";
import type { Return } from "@loft/plugin/server/Returns";
import type { FollowsSpending } from "@loft/plugin/server/Spending";
import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { StorageKind } from "@loft/plugin/server/StorageKinds";
import type { WantsOfPlugin } from "@loft/plugin/server/Wants";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { putWhileOpen } from "./putWhileOpen.ts";

export type ReadingOf = (item: PluginItem) => Option.Option<Reading | null>;

interface Hook<Of, A> {
  readonly plugin: PluginId;
  readonly run: (of: Of) => Effect.Effect<A>;
}

const scopedRegistry = <Value, Key = Value>(key: (value: Value) => Key) => {
  const entries = new Map<Key, Value>();
  const all = () => [...entries.values()];
  const register = (value: Value) => putWhileOpen(entries, key(value), value);
  const each = (tell: (one: Value) => Effect.Effect<void>) =>
    Effect.suspend(() => Effect.forEach(all(), tell, { discard: true }));
  return { register, all, each, get: (id: Key) => entries.get(id), has: (id: Key) => entries.has(id) };
};

const scopedSet = <A>() => scopedRegistry<A>((one) => one);

export const makeItemKinds = () => {
  const kinds = scopedRegistry<PluginItems, PluginItemKind>((items) => items.kind);
  // One that throws would break every run of the thread from then on. The plain text does as well.
  const readingOf: ReadingOf = (item) =>
    Option.flatten(Result.getSuccess(Result.try(() => kinds.get(item.kind)?.reading(item) ?? Option.none())));
  return { register: kinds.register, readingOf };
};

const makeStorageKinds = () => {
  const kinds = scopedRegistry<StorageKind, StorageKindId>((kind) => kind.id);
  const get = Effect.fnUntraced(function* (id: StorageKindId) {
    const kind = kinds.get(id);
    if (kind === undefined) {
      return yield* new BlobProblem({
        reason: "Unavailable",
        detail: `The plugin that opens this storage (${pluginOfKind(id)}) isn't available`,
      });
    }
    return kind;
  });
  const isThere = (place: StoragePlace) => Effect.sync(() => place._tag === "Folder" || kinds.has(place.kind));
  return { register: kinds.register, get, isThere };
};

const makeToolSets = () => {
  type Owner = { readonly id: PluginId; readonly name: string };
  const taken = scopedSet<{ readonly set: string; readonly plugin: Owner }>();
  const owner = (set: string) => taken.all().find((one) => one.set === set)?.plugin;
  const take = (set: string, plugin: Owner) =>
    Effect.suspend(() => {
      if (isOwnName(set)) {
        return Effect.die(new Error(`Loft calls its own tools ${set}`));
      }
      const by = owner(set);
      if (by !== undefined && by.id !== plugin.id) {
        return Effect.die(new Error(`The plugin “${by.name}” has tools called ${set} already`));
      }
      return taken.register({ set, plugin });
    });
  return { take, ownerOf: (set: string) => Effect.sync(() => owner(set)?.name) };
};

const makeBelongings = () => {
  const known = scopedSet<PluginBelongings>();
  const of = Effect.fn("Belongings.of")(function* (ids: ReadonlyArray<ProjectId>) {
    const all = yield* Effect.forEach(known.all(), ({ of, one, several }) =>
      Effect.map(of(ids), (kept) =>
        kept.flatMap((some) => (some.count === 0 ? [] : [Object.assign({ one, several }, some)])),
      ),
    );
    return all.flat();
  });
  return { register: known.register, of };
};

const makeOutcomes = () => {
  const known = scopedSet<{ readonly plugin: PluginId; readonly outcomes: KnownOutcomes }>();
  const all = Effect.gen(function* () {
    const results = yield* Effect.forEach(
      known.all(),
      ({ plugin, outcomes }) =>
        outcomes.all.pipe(
          Effect.catchDefect((defect) =>
            Effect.as(Effect.logError("What a plugin knows of projects is not known", { plugin, defect }), undefined),
          ),
        ),
      { concurrency: "unbounded" },
    );
    // A plugin that cannot say what it knows might say "not yet".
    return results.includes(undefined) ? [] : results.flatMap((some) => some ?? []);
  });
  return { all, register: (plugin: PluginId, outcomes: KnownOutcomes) => known.register({ plugin, outcomes }) };
};

const makeWants = Effect.gen(function* () {
  const { add, all } = yield* makeAdded<WantsOfPlugin>();
  const of = Effect.fn("AddedWants.of")(function* (id: ThreadId) {
    const wants = yield* Effect.forEach(yield* all, ({ by, thing }) =>
      Effect.suspend(() => thing.of(id)).pipe(
        Effect.map((some) => some.map((one) => ({ ...one, id: `${by}:${one.id}` }))),
        Effect.catchDefect((defect) =>
          Effect.as(Effect.logError("What a plugin wants the person for is not known", { plugin: by, defect }), []),
        ),
      ),
    );
    return wants.flat();
  });
  return { add, of };
});

export const makePluginRegistry = Effect.gen(function* () {
  const spending = scopedSet<FollowsSpending>();
  const spendings: FollowsSpending = {
    used: (used) => spending.each((one) => one.used(used)),
    passedOn: (from, to) => spending.each((one) => one.passedOn(from, to)),
  };
  const splits = scopedSet<FollowsSplit>();
  const repeating = scopedSet<string>();

  return {
    kinds: makeItemKinds(),
    storageKinds: makeStorageKinds(),
    toolSets: makeToolSets(),
    repeating,
    belongings: makeBelongings(),
    outcomes: makeOutcomes(),
    spendings: { ...spendings, register: spending.register },
    splits: { register: splits.register, tell: (split: Split) => splits.each((follow) => follow(split)) },
    restHooks: {
      resting: scopedSet<Hook<Rest, void>>(),
      returning: scopedSet<Hook<Return, boolean>>(),
      about: scopedSet<Hook<Thread, ReadonlyArray<string>>>(),
    },
    channels: yield* makeAdded<NotificationChannel>(),
    wants: yield* makeWants,
  };
});

export class PluginRegistry extends Context.Service<PluginRegistry, Effect.Success<typeof makePluginRegistry>>()(
  "@loft/server/plugins/PluginRegistry",
) {}

export const PluginRegistryLive = Layer.effect(PluginRegistry, makePluginRegistry);
