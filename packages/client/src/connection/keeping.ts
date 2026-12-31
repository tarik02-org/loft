import * as PercentCode from "@loft/utils/PercentCode";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";

/** Something that a device keeps of the server, such as a thread. It goes as a whole; its parts are read and written alone. */
export interface Thing {
  readonly kind: string;
  readonly key: string;
}

/** What is known of one without its parts. */
const About = Schema.Struct({
  usedAt: Schema.Finite,
  /** How many characters each part has. */
  sizes: Schema.Record(Schema.String, Schema.Finite),
});
type About = typeof About.Type;

/** How many characters are kept in all. */
const MOST = 50_000_000;

const ABOUT = "about/";
const PARTS = "part/";
const kindIn = (kind: string) => `${PercentCode.encode(kind)}/`;
const nameOf = ({ kind, key }: Thing) => `${kindIn(kind)}${PercentCode.encode(key)}/`;
const partOf = (name: string, part: string) => name + PercentCode.encode(part);

/**
 * What a device keeps, over any store of keys and values: in what parts something is, and what goes first where there is
 * no more room, which is what was used longest ago.
 *
 * Each part is written by itself. So a write may break off between two of them, and two pages may write the same thing at
 * once: whoever has several parts tells by what is in them whether they belong together.
 */
export const makeKeeping = (store: KeyValueStore.KeyValueStore, most = MOST) => {
  const abouts = KeyValueStore.toSchemaStore(KeyValueStore.prefix(store, ABOUT), About);
  const parts = KeyValueStore.prefix(store, PARTS);

  /** One that cannot be read is written anew. */
  const aboutOf = (name: string) =>
    Effect.map(
      Effect.catchTag(abouts.get(name), "SchemaError", () => Effect.succeedNone),
      Option.getOrUndefined,
    );
  /** Of what was written or used here, so that all of a write begins at once: the page may be gone in a moment. */
  const known = new Map<string, About>();
  /** How often all of it was cleared. */
  let cleared = 0;
  /**
   * Changes what is known of a thing, together with its parts. Nothing comes between what is known and what `change` makes
   * of it, and nothing is written after somebody has signed out meanwhile.
   */
  const changeAbout = (
    name: string,
    change: (
      about: About | undefined,
    ) => readonly [About, ReadonlyArray<Effect.Effect<void, KeyValueStore.KeyValueStoreError>>] | undefined,
  ) =>
    Effect.gen(function* () {
      const before = cleared;
      const kept = known.has(name) ? undefined : yield* aboutOf(name);
      const changed = before === cleared ? change(known.get(name) ?? kept) : undefined;
      if (changed !== undefined) {
        const [about, others] = changed;
        known.set(name, about);
        yield* Effect.all([...others, abouts.set(name, about)], { concurrency: "unbounded", discard: true });
      }
    });
  const dropNamed = (name: string) => {
    known.delete(name);
    return Effect.andThen(abouts.remove(name), parts.clearPrefix(name));
  };

  return {
    /** The parts of these names, or all, as far as they are there. */
    read: Effect.fnUntraced(function* (thing: Thing, names?: ReadonlyArray<string>) {
      const name = nameOf(thing);
      const wanted = names ?? Object.keys((yield* aboutOf(name))?.sizes ?? {});
      const found = yield* Effect.forEach(
        wanted,
        (part) => Effect.map(parts.get(partOf(name, part)), (value) => [part, value] as const),
        { concurrency: "unbounded" },
      );
      return new Map(found.flatMap(([part, value]) => (value === undefined ? [] : [[part, value] as const])));
    }),

    /** Puts these in the place of what they were, or takes away those that have no value. It is used by that. */
    write: Effect.fnUntraced(function* (thing: Thing, changed: ReadonlyMap<string, string | undefined>) {
      const name = nameOf(thing);
      const usedAt = yield* Clock.currentTimeMillis;
      yield* changeAbout(name, (about) => {
        const sizes = new Map(Object.entries(about?.sizes ?? {}));
        for (const [part, value] of changed) {
          if (value === undefined) {
            sizes.delete(part);
          } else {
            sizes.set(part, value.length);
          }
        }
        return [
          { usedAt, sizes: Object.fromEntries(sizes) },
          Array.from(changed, ([part, value]) =>
            value === undefined ? parts.remove(partOf(name, part)) : parts.set(partOf(name, part), value),
          ),
        ];
      });
    }),

    /** Somebody looks at it. */
    use: Effect.fnUntraced(function* (thing: Thing) {
      const usedAt = yield* Clock.currentTimeMillis;
      yield* changeAbout(nameOf(thing), (about) => about && [{ ...about, usedAt }, []]);
    }),

    /** Of all things of a kind. */
    keys: (kind: string) =>
      Effect.map(KeyValueStore.prefix(store, ABOUT).keys, (all) =>
        all.flatMap((name) =>
          name.startsWith(kindIn(kind)) ? Option.toArray(PercentCode.decode(name.slice(kindIn(kind).length, -1))) : [],
        ),
      ),

    drop: (thing: Thing) => dropNamed(nameOf(thing)),

    /** Drops all of a kind but these. */
    dropOthers: Effect.fnUntraced(function* (kind: string, keys: ReadonlySet<string>) {
      const left = new Set([...keys].map((key) => nameOf({ kind, key })));
      const all = yield* KeyValueStore.prefix(store, ABOUT).keys;
      yield* Effect.forEach(
        all.filter((name) => name.startsWith(kindIn(kind)) && !left.has(name)),
        dropNamed,
        { discard: true },
      );
    }),

    /** Makes room, and takes away parts of which nothing is known, as where a write broke off. It looks at all there is. */
    trim: Effect.gen(function* () {
      const keys = yield* store.keys;
      const names = keys.flatMap((key) => (key.startsWith(ABOUT) ? [key.slice(ABOUT.length)] : []));
      const all = yield* Effect.forEach(
        names,
        (name) => Effect.map(aboutOf(name), (about): readonly [string, About | undefined] => [name, about]),
        { concurrency: "unbounded" },
      );
      const left = new Map<string, About>();
      let size = 0;
      for (const [name, about] of all.toSorted(([, one], [, other]) => (other?.usedAt ?? 0) - (one?.usedAt ?? 0))) {
        size += Object.values(about?.sizes ?? {}).reduce((sum, one) => sum + one, 0);
        if (about === undefined || size > most) {
          yield* dropNamed(name);
        } else {
          left.set(name, about);
        }
      }
      const isKnown = (key: string) => {
        const end = key.lastIndexOf("/") + 1;
        const sizes = left.get(key.slice(PARTS.length, end))?.sizes ?? {};
        return Option.exists(PercentCode.decode(key.slice(end)), (part) => sizes[part] !== undefined);
      };
      yield* Effect.forEach(
        keys.filter((key) => key.startsWith(PARTS) && !isKnown(key)),
        store.remove,
        { discard: true },
      );
    }),

    clear: Effect.suspend(() => {
      cleared += 1;
      known.clear();
      return store.clear;
    }),
  };
};
