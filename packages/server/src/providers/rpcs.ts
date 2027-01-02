import { HarnessRpcs } from "@loft/domain/HarnessRpcs";
import { ProviderRpcs } from "@loft/domain/ProviderRpcs";
import * as Effect from "effect/Effect";

import { harnessFiles } from "../actions/harnessFiles.ts";
import { removeProvider } from "../actions/removeProvider.ts";
import { endSignInToHarness, signInToHarness } from "../actions/signInToHarness.ts";
import { Engines } from "../engines/Engines.ts";
import { ImageModels } from "../images/ImageModels.ts";
import { Threads } from "../threads/Threads.ts";
import { Harnesses } from "./Harnesses.ts";
import { ProviderHealth } from "./ProviderHealth.ts";
import { Providers } from "./Providers.ts";

export const providerRpcs = ProviderRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Providers;
    const health = yield* ProviderHealth;
    const threads = yield* Threads;
    const engines = yield* Engines;
    const harnesses = yield* Harnesses;
    const images = yield* ImageModels;
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof removeProvider>>>();
    return ProviderRpcs.of({
      "providers.list": () => store.list,
      "providers.health": () => health.list,
      "providers.resetHealth": (key) => threads.resetHealth(key),
      "providers.presets": () => store.presets,
      "providers.save": ({ name, ...provider }) => store.save(name, provider),
      "providers.check": ({ name }) => store.check(name),
      "providers.saveModels": ({ name, models }) => store.saveModels(name, models),
      "providers.addModel": ({ name, id }) => store.addModel(name, id),
      "providers.removeModel": ({ name, id }) => store.removeModel(name, id),
      "providers.marks": () => Effect.map(Effect.all([store.marks, harnesses.marks]), (all) => all.flat()),
      "providers.setMark": ({ name, mark }) => store.setMark(name, mark),
      "providers.setZones": ({ name, zones }) => store.setZones(name, zones),
      "providers.setTurnLimits": ({ name, limits }) => store.setTurnLimits(name, limits),
      "providers.remove": ({ name }) => Effect.provideContext(removeProvider(name), services),
      "providers.models": () => engines.models,
      "providers.imageModels": () => images.models,
    });
  }),
);

export const harnessRpcs = HarnessRpcs.toLayer(
  Effect.gen(function* () {
    const { list, kinds, save, look, remove } = yield* Harnesses;
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof harnessFiles | typeof signInToHarness>>>();
    return HarnessRpcs.of({
      "harnesses.files": (asked) => Effect.provideContext(harnessFiles(asked), services),
      "harnesses.list": () => list,
      "harnesses.kinds": () => kinds,
      "harnesses.save": save,
      "harnesses.look": ({ name }) => look(name),
      "harnesses.signIn": ({ name }) => Effect.provideContext(signInToHarness(name), services),
      "harnesses.endSignIn": ({ name }) => Effect.provideContext(endSignInToHarness(name), services),
      "harnesses.remove": ({ name }) => remove(name),
    });
  }),
);
