import { atomically, query } from "@loft/database/statements";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Profile from "@loft/domain/Profile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { Engines } from "../engines/Engines.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { Profiles } from "./Profiles.ts";
import { ProfileStore } from "./ProfileStore.ts";
import { ProfileStoreLive } from "./ProfileStoreLive.ts";

const setupOf = ({ name, compactAt, maxSteps, handover, options }: Profile.SaveProfile): Profile.Setup => ({
  profile: name,
  compactAt,
  maxSteps,
  ...(handover === undefined ? {} : { handover }),
  options,
});
export const makeProfiles = Effect.fn("makeProfiles")(function* () {
  const store = yield* ProfileStore;
  const engines = yield* Engines;
  const threads = yield* ThreadStore;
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
    const { formerOptions = [] } = running.engine;
    const offered = Object.fromEntries(Object.entries(options).filter(([name]) => !formerOptions.includes(name)));
    yield* running.readOptions(offered).pipe(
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
    remove: (id) => query(store.remove(id)),
    choose: Effect.fn("Profiles.choose")(function* (
      chosen,
      { settings, engine, preferred, effort, speed = "normal", context = null, cache = null },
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
      const { id, model, engine: runs } = profile;
      return {
        model,
        engine: runs,
        effort: profile.effort,
        ...(profile.speed === undefined ? {} : { speed: profile.speed }),
        context: null,
        cache: null,
        profileId: id,
        setup: setupOf(profile),
      };
    }),
  });
});

export const ProfilesLive = Layer.effect(Profiles, makeProfiles()).pipe(
  Layer.provide(Layer.merge(ThreadStoreLive, ProfileStoreLive)),
);
