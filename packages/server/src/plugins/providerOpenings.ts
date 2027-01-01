import { ask as askStore } from "@loft/database/Store";
import { EngineId } from "@loft/domain/Engine";
import type { PluginId } from "@loft/domain/Plugin";
import type { PluginPlace } from "@loft/domain/Storage";
import { underOwnName } from "@loft/plugin/host/ownName";
import { Engines } from "@loft/plugin/server/Engines";
import { Environments } from "@loft/plugin/server/Environments";
import type { Conversation } from "@loft/plugin/server/Handover";
import { Handovers } from "@loft/plugin/server/Handovers";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import { Models } from "@loft/plugin/server/Models";
import { PasswordPlaces } from "@loft/plugin/server/PasswordPlaces";
import { Updatables } from "@loft/plugin/server/Updatables";
import { SignIns } from "@loft/plugin/server/SignIns";
import { Skills } from "@loft/plugin/server/Skills";
import { StorageKinds } from "@loft/plugin/server/StorageKinds";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { Requests } from "../access/Requests.ts";
import { StorageStore } from "../blobs/StorageStore.ts";
import { Changes } from "../changes/Changes.ts";
import { Connections } from "../credentials/Connections.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Engines as EnginesHere } from "../engines/Engines.ts";
import { Handovers as HandoversHere } from "../engines/Handovers.ts";
import { SideModels } from "../asking/SideModels.ts";
import { makePluginPrepared } from "../engines/preparedHandovers.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { Providers } from "../providers/Providers.ts";
import { Harnesses as HarnessesHere } from "../providers/Harnesses.ts";
import { Skills as SkillsHere } from "../skills/Skills.ts";
import { AllUpdates } from "../updates/AllUpdates.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { makePluginEnvironments } from "./environments.ts";

const underOwnPrefix = <A, E, R>(id: PluginId, what: string, name: string, add: Effect.Effect<A, E, R>) =>
  name === id || name.startsWith(`${id}-`)
    ? add
    : Effect.die(new Error(`The name ${name} of ${what} does not begin with ${id}`));

export const providerOpenings = Effect.gen(function* () {
  const { describe } = yield* Connections;
  const changes = yield* Changes;
  const credentialPlaces = yield* CredentialPlaces;
  const engines = yield* EnginesHere;
  const handovers = yield* HandoversHere;
  const environmentProviders = yield* EnvironmentProviders;
  const providers = yield* Providers;
  const harnesses = yield* HarnessesHere;
  const skills = yield* SkillsHere;
  const requests = yield* Requests;
  const updates = yield* AllUpdates;
  const registry = yield* PluginRegistry;
  const storages = yield* StorageStore;
  const prepared = yield* makePluginPrepared();

  return Context.make(Handovers, {
    add: (strategy, { id }) => {
      const withPrepared = (request: Conversation) => ({ ...request, prepared: prepared(id, request.threadId) });
      return handovers.register(`${id}/${strategy.id}`, {
        ...strategy,
        takes: (request, options) => strategy.takes(withPrepared(request), options),
        make: (request, options) => strategy.make(withPrepared(request), options),
      });
    },
  }).pipe(
    Context.add(Skills, {
      add: (skill, { id }) => underOwnPrefix(id, "a skill", skill.name, skills.bring(id, skill)),
    }),
    Context.add(SignIns, { add: describe }),
    Context.add(Engines, {
      // By that its sessions are found when the plugin's data is deleted.
      add: (engine, { id }) =>
        underOwnName(id, { what: "an engine", name: engine.id, isWhole: true }, engines.register(engine)),
    }),
    Context.add(Environments, {
      ...(yield* makePluginEnvironments()),
      // By that its environments are known while it is not there.
      add: (provider, { id }) =>
        underOwnName(
          id,
          { what: "what makes environments", name: provider.id },
          environmentProviders.register(provider),
        ),
    }),
    Context.add(PasswordPlaces, {
      changed: changes.tell("credentials"),
      opened: Effect.fnUntraced(function* (name) {
        const waiting = (yield* requests.open).filter(({ ask }) => ask._tag === "Visit" && ask.unlock?.place === name);
        // One that somebody answered in this moment needs no other answer.
        yield* Effect.forEach(waiting, (one) => Effect.ignore(requests.answer(one.id, { _tag: "Visited" })), {
          discard: true,
        });
      }),
      add: (place, { id }) =>
        underOwnPrefix(
          id,
          "a place for passwords",
          place.name,
          Effect.andThen(
            credentialPlaces.register({ ...place, plugin: id }),
            Effect.acquireRelease(changes.tell("credentials"), () => changes.tell("credentials")),
          ),
        ),
    }),
    Context.add(Models, {
      ...(yield* SideModels),
      add: providers.know,
      providers: providers.opened,
      changes: changes.topics.pipe(
        Stream.filter((news) => news.includes("providers")),
        Stream.map(() => {}),
      ),
      services: Effect.map(providers.list, (all) =>
        all.map(({ baseUrl, models }) => ({ baseUrl, models: models.map(({ id }) => id) })),
      ),
    }),
    Context.add(Harnesses, {
      add: (program, { id }) => harnesses.know(program, EngineId.make(id)),
      there: harnesses.there,
    }),
    Context.add(Updatables, {
      add: (kind, { id }) => underOwnName(id, { what: "a kind of things to update", name: kind.id }, updates.add(kind)),
      changed: changes.tell("updates"),
    }),
    Context.add(StorageKinds, {
      places: Effect.map(askStore(storages.places), (all) =>
        all.filter((place): place is PluginPlace => place._tag === "Plugin"),
      ),
      // By that a storage says whose it is while the plugin is not there.
      add: (kind, { id }) =>
        underOwnName(
          id,
          { what: "a kind of storage", name: kind.id },
          Effect.andThen(
            // Said once it is there, and again once it is gone.
            Effect.acquireRelease(Effect.void, () => changes.tell("storages")),
            Effect.andThen(registry.storageKinds.register(kind), changes.tell("storages")),
          ),
        ),
    }),
  );
});
