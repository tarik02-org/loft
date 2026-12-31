import type * as Provider from "@loft/domain/Provider";
import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import type { ProvidedModel } from "@loft/plugin/server/Models";

import type { ListedModel } from "./ProviderStore.ts";
import { lookUp } from "./known.ts";
import type { Known } from "./known.ts";
import type { KnownProvider } from "./providerKeys.ts";
import { addressFor, protocolOf } from "./speaking.ts";

/** A model as engines are told of it: what a person says, and otherwise what is usual. */
const provided = (baseUrl: string, { id, usual, own }: Provider.ProviderModel, { spoken, made, released }: Known) => {
  const protocol = own.protocol ?? usual.protocol;
  const model: ProvidedModel = {
    id,
    name: own.name ?? usual.name,
    ...(made === null ? {} : { made }),
    ...(released === null ? {} : { released }),
    protocol,
    baseUrl: spoken?.protocol === protocol ? spoken.baseUrl : addressFor(protocol, baseUrl),
    window: own.window ?? usual.window,
    longestInput: own.longestInput ?? usual.longestInput,
    longestAnswer: own.longestAnswer ?? usual.longestAnswer,
    efforts: own.efforts ?? usual.efforts,
    takes: own.takes ?? usual.takes,
    makes: own.makes ?? usual.makes,
    ...(usual.speedPrices === undefined ? {} : { speedPrices: usual.speedPrices }),
    price: own.price === undefined ? usual.price : { ...own.price, tiers: [] },
  };
  return model;
};

/** Which models providers have, and what is known of each: by a person, by catalogs, and by its name. */
export const makeModelsOffered = () => {
  const catalogs = new Set<ModelCatalog>();
  /** A long list is asked for again and again, and what a catalog says changes once a day at most. */
  const looked = new Map<string, Known>();
  const find = (baseUrl: string, id: string) => {
    const key = `${baseUrl} ${id}`;
    const found = looked.get(key) ?? lookUp(catalogs, baseUrl, id);
    looked.set(key, found);
    return found;
  };

  const modelsOf = (
    { name, baseUrl, protocol, models, offersAll, isBroken: isWholeBroken }: KnownProvider,
    all: ReadonlyArray<ListedModel>,
  ): ReadonlyArray<Provider.ProviderModel> => {
    if (isWholeBroken) {
      return [];
    }
    const said = new Map(all.flatMap((row) => (row.provider === name ? [[row.model, row]] : [])));
    const typed = [...said.values()].filter(({ model, isTyped }) => isTyped && !models.includes(model));
    return [...models, ...typed.map(({ model }) => model)].map((id) => {
      const { own = {}, isTyped = false, isBroken = false } = said.get(id) ?? {};
      const found = find(baseUrl, id);
      const model: Provider.ProviderModel = {
        id,
        isTyped: isTyped && !models.includes(id),
        // Nobody types in what they do not want. Of a broken one it may have been said that it is not to be offered.
        isOffered: !isBroken && (own.isOffered ?? (offersAll || isTyped)),
        usual: {
          name: found.name ?? id,
          protocol: protocolOf({ baseUrl, protocol }, id, found),
          ...found.facts,
        },
        from: found.from,
        own,
      };
      return isBroken ? Object.assign(model, { isBroken }) : model;
    });
  };

  return {
    find,
    catalogs: {
      add: (catalog: ModelCatalog) => {
        catalogs.add(catalog);
      },
      remove: (catalog: ModelCatalog) => {
        catalogs.delete(catalog);
      },
      /** They have something else to say. */
      lookAgain: () => {
        looked.clear();
      },
    },
    presets: () => [...catalogs].flatMap(({ presets }) => presets),
    /** What catalogs know that a service has, for one that is not asked itself. */
    usualAt: (baseUrl: string) => [...new Set([...catalogs].flatMap((catalog) => catalog.modelsAt(baseUrl)))],
    modelsOf,
    offeredBy: (one: KnownProvider, all: ReadonlyArray<ListedModel>) =>
      modelsOf(one, all).flatMap((model) =>
        model.isOffered ? [provided(one.baseUrl, model, find(one.baseUrl, model.id))] : [],
      ),
  };
};
