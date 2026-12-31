import type { KnownModel, ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import { serviceAt, makerOf } from "@loft/domain/modelNames";

import type { Entry, Service } from "./Knowledge.ts";

/** All that is known now. */
interface Knowledge {
  readonly day: string;
  readonly addresses: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly makers: ReadonlyArray<Entry>;
  readonly services: ReadonlyMap<string, Service>;
}

interface Looking extends Pick<ModelCatalog, "find" | "modelsAt"> {
  /** The services at an address, also those of which nothing else is known. */
  readonly servicesAt: (baseUrl: string) => ReadonlyArray<string>;
  /** Whose service has the price that counts through a gateway. */
  readonly makerOf: (id: string) => string | undefined;
}

const known = (
  { name, window, longestInput, longestAnswer, efforts, takes, makes, released, price, protocol, rates }: Entry,
  day: string,
  whose: string | undefined,
  service?: Service,
): KnownModel => {
  const baseUrl = service?.speaks.find((spoken) => spoken.protocol === protocol)?.baseUrl;
  return {
    name: name ?? null,
    made: whose ?? null,
    isOfService: service !== undefined,
    window: window ?? null,
    longestInput: longestInput ?? null,
    longestAnswer: longestAnswer ?? null,
    efforts: efforts ?? null,
    takes,
    makes,
    released: released ?? null,
    price: price ?? null,
    ...(rates === undefined
      ? {}
      : {
          speedPrices: Object.fromEntries(
            rates
              .filter(({ from, until }) => (from === undefined || from <= day) && (until === undefined || day < until))
              .map((rate) => [rate.speed, rate.price]),
          ),
        }),
    spoken:
      protocol === undefined || baseUrl === undefined
        ? null
        : // Whoever speaks Anthropic's protocol wants what comes before the version.
          { protocol, baseUrl: protocol === "anthropic-messages" ? baseUrl.replace(/\/v\d+$/, "") : baseUrl },
  };
};

const makerIn = (made: string) => made.slice(0, made.indexOf("/"));

export function lookIn({ addresses, makers, services, day }: Knowledge): Looking {
  /** By whose it is and what they call it. */
  const made = new Map(makers.map((entry) => [entry.id, entry]));
  /** How the maker itself offers it, with a price. */
  const offered = new Map<string, Entry>();
  /** By the name that all use for it, `<maker>/<name>` of those above. */
  const named = new Map(makers.map(({ id }) => [makerOf(id).name, id]));
  const byService = new Map<string, ReadonlyMap<string, Entry>>();
  for (const { id: service, models } of services.values()) {
    byService.set(service, new Map(models.map((entry) => [entry.id, entry])));
    // Other makers' models may be there too, at a price of its own.
    for (const entry of models.filter((one) => makerIn(one.made ?? `${service}/${one.id}`) === service)) {
      const id = `${service}/${entry.id}`;
      const { name } = makerOf(id);
      offered.set(id, entry);
      // Such as one with a date, which only the maker's own service tells of.
      named.set(name, named.get(name) ?? id);
    }
  }

  const servicesAt = (baseUrl: string) => addresses.get(serviceAt(baseUrl)) ?? [];
  const nameIn = (id: string) => {
    const { maker, name } = makerOf(id);
    const found = named.get(name);
    return found !== undefined && (maker === null || maker === makerIn(found)) ? found : undefined;
  };
  return {
    servicesAt,
    makerOf: (id) => {
      const found = nameIn(id);
      return found === undefined ? undefined : makerIn(found);
    },
    find: (baseUrl, id) => {
      const there = servicesAt(baseUrl).flatMap((service) => {
        const entry = byService.get(service)?.get(id);
        const of = services.get(service);
        return entry === undefined || of === undefined ? [] : [{ entry, service: of }];
      });
      const [first] = there;
      // The service says itself whose model it is, whatever it calls it.
      const own = first === undefined ? nameIn(id) : (first.entry.made ?? `${first.service.id}/${first.entry.id}`);
      const byMaker = own === undefined ? undefined : offered.get(own);
      const lab = made.get(byMaker?.made ?? own ?? "");
      return [
        ...there.slice(0, 1).map(({ entry, service }) => known(entry, day, own, service)),
        ...[byMaker, lab].flatMap((entry) =>
          entry === undefined ? [] : [{ ...known(entry, day, own), spoken: null }],
        ),
      ];
    },
    modelsAt: (baseUrl) =>
      servicesAt(baseUrl)
        .flatMap((service) => services.get(service)?.models ?? [])
        .flatMap(({ id, protocol, isRetired = false }) => (protocol === undefined || isRetired ? [] : [id])),
  };
}
