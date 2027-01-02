import * as JsonText from "@loft/utils/JsonText";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { isSignedOut } from "#/connection/client.ts";
import { here } from "#/connection/place.ts";
import { makeKeeping } from "#/connection/keeping.ts";

type Keeping = ReturnType<typeof makeKeeping>;

/** What this device keeps, for as long as the page is there. */
const [opened, openAgain] = Effect.runSync(
  Effect.cachedInvalidateWithTTL(
    Effect.gen(function* () {
      const { kept } = yield* here;
      return makeKeeping(Context.get(yield* Layer.build(kept), KeyValueStore.KeyValueStore));
    }).pipe(Effect.provideService(Scope.Scope, Scope.makeUnsafe())),
    Duration.infinity,
  ),
);

/**
 * Some browsers have no storage in a private window, take it away when there is little room, or end it in a page that
 * nobody sees. Nobody is told: it is as if there was nothing, and the next one tries it anew.
 */
const attempt = <A, E>(use: (keeping: Keeping) => Effect.Effect<A, E>, otherwise: A): Effect.Effect<A> =>
  Effect.flatMap(opened, use).pipe(
    Effect.tapCause(() => openAgain),
    // BOUNDARY: A browser may deny storage by a defect or a typed error; either means an empty cache until reopened.
    Effect.catchCause((cause) => (Cause.hasInterrupts(cause) ? Effect.interrupt : Effect.succeed(otherwise))),
  );

/**
 * Safari may never answer. Nobody waits for that longer than for the server: a second, but only of the time in which the
 * page could have heard the answer. A slow device is busy for longer than that as the app begins, and would have nothing.
 */
const patience = Effect.sleep("100 millis").pipe(Effect.repeat({ times: 9 }));

export const forgetKept: Effect.Effect<void> = attempt(({ clear }) => clear, undefined);

/**
 * Makes room now and then, from now on. What a person waits for goes first. The store is there at once, though: if a page
 * made it only as it is left, Chrome would hold it back, and the next page could keep nothing.
 */
export const makeRoom = Effect.fnUntraced(function* () {
  yield* attempt(() => Effect.void, undefined).pipe(
    Effect.andThen(Effect.sleep("10 seconds")),
    Effect.andThen(attempt(({ trim }) => trim, undefined)),
    Effect.repeat(Schedule.spaced("1 hour")),
  );
});

/** What a device keeps of one kind, by keys. */
export interface Kind<Value> {
  /** Something that has one part. */
  readonly get: (key: string) => Effect.Effect<Value | undefined>;
  readonly set: (key: string, value: Value) => Effect.Effect<void>;
  /** The parts of these names, or all. One that cannot be read is thrown away by itself. */
  readonly parts: (key: string, names?: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, Value>>;
  /** Puts these in the place of what they were, or takes away those that have no value. */
  readonly setParts: (key: string, changed: ReadonlyMap<string, Value | undefined>) => Effect.Effect<void>;
  /** Somebody looks at it: what was used longest ago goes first where there is no more room. */
  readonly use: (key: string) => Effect.Effect<void>;
  /** Of all that is kept of it. */
  readonly keys: Effect.Effect<ReadonlyArray<string>>;
  readonly drop: (key: string) => Effect.Effect<void>;
  /** Drops all others, as what is gone from the server. */
  readonly dropOthers: (keys: ReadonlySet<string>) => Effect.Effect<void>;
}

/** That of something that has no others. */
const WHOLE = "";

/**
 * It is kept under a name that has the form of the schema in it. So each update of Loft finds what the one before has
 * kept, but for kinds that have another form since: these begin with nothing. That it can be decoded says too little:
 * what may be missing in the new form is missing in all of the old one, also where the server has it.
 */
export const kindOf = <Schemed extends Schema.Codec<unknown, unknown>>(
  name: string,
  schema: Schemed,
): Kind<Schemed["Type"]> => {
  type Value = Schemed["Type"];
  const text = Schema.fromJsonString(Schema.toCodecJson(schema));
  const decode = Schema.decodeUnknownOption(text);
  const encode = Schema.encodeEffect(text);
  let named: string | undefined;
  const at = (key: string) => {
    named ??= `${name} ${(Hash.string(JsonText.of(Schema.toRepresentation(schema))) >>> 0).toString(36)}`;
    return { kind: named, key };
  };
  const setParts: Kind<Value>["setParts"] = (key, changed) =>
    Effect.gen(function* () {
      const texts = new Map<string, string | undefined>();
      for (const [part, value] of changed) {
        texts.set(part, value === undefined ? undefined : yield* encode(value));
      }
      return texts;
    }).pipe(
      // Asked here, where all writes go through: what is on its way as somebody signs out, or is told only then, as when the
      // page goes, would else be written after all was forgotten. What `write` has begun by then `clear` looks after.
      Effect.flatMap((texts) =>
        attempt(({ write }) => (isSignedOut() ? Effect.void : write(at(key), texts)), undefined),
      ),
      // One that does not fit its schema stops nobody who writes beside it, and says nothing about the storage.
      Effect.catchTag("SchemaError", () => Effect.void),
    );
  const parts: Kind<Value>["parts"] = (key, names) =>
    Effect.gen(function* () {
      const nothing = new Map<string, string>();
      const found = yield* attempt(({ read }) => read(at(key), names), nothing).pipe(
        Effect.raceFirst(Effect.as(patience, nothing)),
      );
      const values = Array.from(found, ([part, value]) => [part, Option.getOrUndefined(decode(value))] as const);
      const broken = values.filter(([, value]) => value === undefined);
      if (broken.length > 0) {
        yield* setParts(key, new Map(broken));
      }
      return new Map(values.filter(([, value]) => value !== undefined));
    });
  return {
    get: (key) => Effect.map(parts(key, [WHOLE]), (all) => all.get(WHOLE)),
    set: (key, value) => setParts(key, new Map([[WHOLE, value]])),
    parts,
    setParts,
    use: (key) => attempt(({ use }) => use(at(key)), undefined),
    // Its name is made only once somebody needs it.
    keys: Effect.suspend(() => attempt(({ keys }) => keys(at("").kind), [])).pipe(
      Effect.raceFirst(Effect.as(patience, [])),
    ),
    drop: (key) => attempt(({ drop }) => drop(at(key)), undefined),
    dropOthers: (keys) => attempt(({ dropOthers }) => dropOthers(at("").kind, keys), undefined),
  };
};
