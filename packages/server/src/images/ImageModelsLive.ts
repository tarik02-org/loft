import type { ImageModel } from "@loft/domain/imageModels";
import { makesImages, modelIdOf, vendorOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { NotMade } from "@loft/plugin/server/Generators";
import type { Generator, WantedImage } from "@loft/plugin/server/Generators";
import { findModel } from "@loft/plugin/server/Models";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Changes } from "../changes/Changes.ts";
import { Providers } from "../providers/Providers.ts";
import { makeWhereOffered } from "../providers/whereOffered.ts";
import { maskText } from "../secrets/mask.ts";
import { ImageModels } from "./ImageModels.ts";

const imageModelOf = (
  provider: string,
  { id: name, name: called, takes, made, released, price }: ProvidedModel,
  where: Pick<ImageModel, "isOff" | "zones">,
): ImageModel => {
  const known = { id: modelIdOf(provider, name), ...(made === undefined ? {} : { made }) };
  return {
    ...known,
    ...where,
    ...(released === undefined ? {} : { released }),
    name: called,
    vendor: vendorOf(known),
    provider,
    takes,
    price,
  };
};

export const makeImageModels = Effect.fn("makeImageModels")(function* () {
  const { tell } = yield* Changes;
  const providers = yield* Providers;
  const whereOffered = yield* makeWhereOffered();
  const generators = new Set<Generator>();
  const generatorOf = (model: ProvidedModel) =>
    makesImages(model) ? [...generators].find(({ protocols }) => protocols.includes(model.protocol)) : undefined;

  const register = Effect.fn("ImageModels.register")((generator: Generator) =>
    Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => generators.add(generator)),
        tell("models"),
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => generators.delete(generator)),
          tell("models"),
        ),
    ).pipe(Effect.asVoid),
  );

  const modelsInModels = Effect.gen(function* () {
    const [where, all] = yield* Effect.all([whereOffered, providers.offered], { concurrency: 2 });
    return all.flatMap(({ provider, models }) =>
      models
        .filter((model) => generatorOf(model) !== undefined)
        .map((model) => imageModelOf(provider, model, where(provider))),
    );
  });

  const make = Effect.fn("ImageModels.make")(function* (id: ModelId, wanted: Omit<WantedImage, "model" | "provider">) {
    const found = findModel(yield* providers.opened, id);
    const generator = found && generatorOf(found.model);
    if (found === undefined || generator === undefined) {
      return yield* new NotMade({ detail: `Nothing makes images with ${id} now` });
    }
    const { name, key, headers } = found.provider;
    // What a service says of a request may repeat what it was signed in with.
    const secrets = [...(key === null ? [] : [key]), ...Object.values(headers)].map(Redacted.value);
    return yield* generator
      .make({ ...wanted, model: found.model, provider: { name, key, headers } })
      .pipe(Effect.catchTag("NotMade", ({ detail }) => new NotMade({ detail: maskText(secrets, detail) })));
  });

  return ImageModels.of({ register, models: modelsInModels, make });
});

export const ImageModelsLive = Layer.effect(ImageModels, makeImageModels());
