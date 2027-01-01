import { atomically, inserted, query, rejectable } from "@loft/database/statements";
import { makeFitting, rows, uuid } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Profile from "@loft/domain/Profile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Engines } from "../engines/Engines.ts";
import { StoredSpeed } from "../history/StoredSpeed.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { Profiles } from "./Profiles.ts";
import { makeEligibility, poolOf, primary, setupOf } from "./targets.ts";

const encodeCompactAt = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.CompactAt)));
const encodeOptions = Schema.encodeEffect(Schema.fromJsonString(Profile.Setup.fields.options));
const encodeTargets = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.Targets)));
const encodeNext = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Profile.Chosen)));

const Row = Schema.Struct({
  ...Profile.Profile.fields,
  speed: StoredSpeed,
  purpose: Schema.NullOr(Schema.String),
  handover: Schema.NullOr(Schema.String),
  strategy: Schema.NullOr(Profile.Strategy),
  targets: Schema.NullOr(Profile.Targets),
  next: Schema.NullOr(Profile.Chosen),
});

const asProfiles = rows(Row);
const asIds = rows(Schema.Struct({ id: Profile.ProfileId }));

const profileOf = ({ purpose, handover, next, strategy, targets, ...profile }: typeof Row.Type): Profile.Profile => ({
  ...profile,
  ...(purpose === null ? {} : { purpose }),
  ...(handover === null ? {} : { handover }),
  ...(targets === null ? {} : { targets }),
  ...(strategy === null ? {} : { strategy }),
  ...(next === null ? {} : { next }),
});

const columns = Effect.fnUntraced(function* (input: Profile.SaveProfile) {
  return {
    compactAt: yield* encodeCompactAt(input.compactAt),
    options: yield* encodeOptions(input.options),
    targets: yield* encodeTargets(input.targets ?? null),
    next: yield* encodeNext(input.next ?? null),
  };
}, Effect.orDie);

const profileRows = (sql: SqlClient.SqlClient, condition: Statement.Fragment) => sql`
    SELECT id::text, name, purpose, engine, model, effort, speed, compact_at AS "compactAt", max_steps AS "maxSteps",
      handover, options, targets, strategy, next
    FROM profiles WHERE ${condition} ORDER BY lower(name)
  `;

export const storedProfiles = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  profileRows(sql, sql`true`).pipe(asProfiles),
);

/** Profiles as people save them. No two are called the same, however that is written. */
export const makeProfileQueries = Effect.fn("makeProfileQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("profiles", Row);

  return {
    /** By their names, without those that cannot be read. */
    list: Effect.map(profileRows(sql, sql`true`).pipe(fitting), (found) => found.map(profileOf)),
    /** One that cannot be read is a defect, and not one that is gone. */
    get: (id: string) =>
      Effect.map(profileRows(sql, sql`id = ${uuid(id)}`).pipe(asProfiles), ([one]) => one && profileOf(one)),
    add: Effect.fn("Profiles.add")(function* (input: Profile.SaveProfile, newId?: string) {
      const { compactAt, options, targets, next } = yield* columns(input);
      const { name, purpose = null, engine, model, effort, speed = "normal", maxSteps, handover = null } = input;
      const { id } = yield* sql`
        INSERT INTO profiles (
          id, name, purpose, engine, model, effort, speed, compact_at, max_steps, handover, options, targets, strategy, next
        ) VALUES (
          ${newId ?? sql`DEFAULT`}, ${name}, ${purpose}, ${engine}, ${model}, ${effort}, ${speed},
          nullif(${compactAt}::text::jsonb, 'null'), ${maxSteps}, ${handover}, ${options}::text::jsonb,
          nullif(${targets}::text::jsonb, 'null'), ${input.strategy ?? null}, nullif(${next}::text::jsonb, 'null')
        ) RETURNING id::text
      `.pipe(asIds, rejectable, inserted);
      return id;
    }),
    /** Changes nothing where there is none. */
    change: Effect.fn("Profiles.change")(function* (id: string, input: Profile.SaveProfile) {
      const { compactAt, options, targets, next } = yield* columns(input);
      const { name, purpose = null, engine, model, effort, speed = "normal", maxSteps, handover = null } = input;
      yield* rejectable(sql`
        UPDATE profiles SET name = ${name}, purpose = ${purpose}, engine = ${engine}, model = ${model}, effort = ${effort}, speed = ${speed},
          compact_at = nullif(${compactAt}::text::jsonb, 'null'), max_steps = ${maxSteps}, handover = ${handover},
          options = ${options}::text::jsonb, targets = nullif(${targets}::text::jsonb, 'null'), strategy = ${input.strategy ?? null},
          next = nullif(${next}::text::jsonb, 'null')
        WHERE id = ${uuid(id)}
      `);
    }),
    remove: (id: string) => Effect.asVoid(sql`DELETE FROM profiles WHERE id = ${uuid(id)}`),
  };
});
export type ProfileQueries = Effect.Success<ReturnType<typeof makeProfileQueries>>;

export const makeProfiles = Effect.fn("makeProfiles")(function* (store: ProfileQueries) {
  const engines = yield* Engines;
  const threads = yield* ThreadStore;
  const eligibility = yield* makeEligibility;
  const cursors = new Map<Profile.ProfileId, number>();
  const provideSql = Effect.provideService(SqlClient.SqlClient, yield* SqlClient.SqlClient);

  const get = Effect.fnUntraced(function* (id: string) {
    return (yield* query(store.get(id))) ?? (yield* new NotFound({ entity: "Profile", id }));
  });

  /** One of an engine that is turned off is kept as it is: it knows its options best. */
  const checkOptions = Effect.fnUntraced(function* ({ engine, options }: Profile.SaveProfile) {
    const running = yield* engines.find(engine);
    if (running === undefined) {
      return;
    }
    yield* running.readOptions(options).pipe(
      Effect.mapError(
        ({ message }) =>
          new Rejected({
            reason: "Invalid",
            detail: `${running.engine.name} doesn't accept these options: ${message}`,
          }),
      ),
    );
  });

  return Profiles.of({
    // Whoever chooses a model reads them all.
    list: query(store.list),
    create: Effect.fn("Profiles.create")(function* (input, newId) {
      yield* checkOptions(input);
      const id = yield* store.add(input, newId);
      return yield* Effect.orDie(get(id));
    }),
    update: Effect.fn("Profiles.update")(function* (id, input) {
      yield* checkOptions(input);
      const { engine, model, effort, speed = "normal" } = input;
      yield* Effect.gen(function* () {
        yield* store.change(id, input);
        yield* query(
          threads.followProfile(Profile.ProfileId.make(id), {
            engine,
            model,
            effort,
            speed,
            setup: setupOf(input),
          }),
        );
      }).pipe(atomically, provideSql);
      return yield* get(id);
    }),
    remove: Effect.fn("Profiles.remove")(function* (id) {
      yield* query(store.remove(id));
      cursors.delete(id);
    }),
    choose: Effect.fn("Profiles.choose")(function* (
      chosen,
      { settings, starting, engine, preferred, effort, speed = "normal", context = null, cache = null },
    ) {
      if (typeof chosen === "string") {
        // Who says the engine says all of it. Otherwise the provider may be another one that has the same model.
        const route = engine === undefined ? yield* engines.route(settings, chosen, preferred) : undefined;
        const runs = engine ?? route?.engine ?? preferred ?? null;
        return {
          model: route?.id ?? chosen,
          engine: runs,
          effort,
          ...(speed === "normal" ? {} : { speed }),
          context,
          cache,
          profileId: null,
          setup: null,
        };
      }
      const profile = yield* get(chosen.profile);
      const first = primary(profile);
      const fallback = Profile.fallbackOf(profile);
      if (fallback._tag !== "Pool" || fallback.targets.length === 0) {
        return first;
      }

      const known = { settings, models: yield* engines.models };
      const eligible = yield* eligibility(known, starting ? undefined : first);
      const all = fallback.targets.some((target) => typeof target !== "string") ? yield* query(store.list) : [];
      const order = poolOf(profile, all, known);
      const healthy = yield* Effect.filter(order, (one) => Effect.map(eligible(one), (result) => result !== undefined));
      if (!starting || fallback.strategy !== "balance" || healthy.length < 2) {
        return healthy[0] ?? first;
      }

      const index = (cursors.get(profile.id) ?? 0) % healthy.length;
      cursors.set(profile.id, index + 1);
      return healthy[index] ?? first;
    }),
  });
});

export const ProfilesLive = Layer.effect(Profiles, Effect.flatMap(makeProfileQueries(), makeProfiles)).pipe(
  Layer.provide(ThreadStoreLive),
);
