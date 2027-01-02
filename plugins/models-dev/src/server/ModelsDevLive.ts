import { passingOver, query, throughOutages } from "@loft/database/statements";
import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import { Models } from "@loft/plugin/server/Models";
import type { ServiceInUse } from "@loft/plugin/server/Models";
import * as DateTime from "effect/DateTime";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { Makers, Service, Snapshot } from "./Knowledge.ts";
import type { Entry } from "./Knowledge.ts";
import { KnowledgeStore } from "./KnowledgeStore.ts";
import { KnowledgeStoreLive } from "./KnowledgeStoreLive.ts";
import { ModelsDev } from "./ModelsDev.ts";
import { lookIn } from "./catalog.ts";
import { readIndex, readMakers, readService } from "./site.ts";
import type { NotRead } from "./site.ts";
import snapshotData from "./snapshot.json" with { type: "json" };

const SITE = "https://models.dev";
/** How often it is looked whether a day is over, or a service was set up that nothing is known of. */
const LOOKS = Schedule.spaced("5 minutes");
/** Beside services, whose names begin with `SERVICE`. */
const MAKERS = "makers";
const SERVICE = "service:";

const decodeSnapshot = Schema.decodeUnknownEffect(Snapshot);
const encodeMakers = Schema.encodeEffect(Schema.fromJsonString(Makers));
const encodeService = Schema.encodeEffect(Schema.fromJsonString(Service));
// What another version of Loft kept may have another form. It is read again then.
const decodeMakers = Schema.decodeUnknownOption(Makers);
const decodeService = Schema.decodeUnknownOption(Service);

export const makeModelsDev = Effect.fn("makeModelsDev")(function* () {
  const store = yield* KnowledgeStore;
  const http = yield* HttpClient.HttpClient;
  const providers = yield* Models;
  // An empty variable counts as one that is not set, so forbidding it takes a word.
  const address = (yield* Config.String("LOFT_MODELS_DEV_URL").pipe(Config.withDefault(""))) || SITE;
  const site = address === "off" ? null : address.replace(/\/+$/, "");
  const snapshot = yield* decodeSnapshot(snapshotData);
  const addresses = new Map(Object.entries(snapshot.addresses));

  let makers: { readonly version: string; readonly data: ReadonlyArray<Entry> } = snapshot.makers;
  const services = new Map(snapshot.services.map((service) => [service.data.id, service]));
  const today = Effect.map(DateTime.now, DateTime.formatIsoDate);
  let day = yield* today;
  const look = () =>
    lookIn({
      day,
      addresses,
      makers: makers.data,
      services: new Map(Array.from(services, ([id, { data }]) => [id, data])),
    });
  let looking = look();
  const changes = yield* PubSub.sliding<void>(1);

  const catalog: ModelCatalog = {
    name: "models.dev",
    isOfEngine: false,
    presets: [],
    find: (baseUrl, id) => looking.find(baseUrl, id),
    modelsAt: (baseUrl) => looking.modelsAt(baseUrl),
    changes: Stream.fromPubSub(changes),
  };

  /** When each row was written that was read, by its name. */
  const taken = new Map<string, string>();
  /** Takes in what is kept, also by another server. A newer Loft may have come with newer data. */
  const load = Effect.gen(function* () {
    const kept = yield* query(store.readSince(snapshot.taken));
    const news = kept.filter(({ name, at }) => taken.get(name) !== at);
    for (const { name, at } of news) {
      const row = yield* query(store.document(name));
      if (row === undefined) {
        continue;
      }
      const { version } = row;
      taken.set(name, at);
      if (name === MAKERS) {
        makers = Option.match(decodeMakers(row.data), { onNone: () => makers, onSome: (data) => ({ version, data }) });
      } else {
        Option.map(decodeService(row.data), (data) => services.set(data.id, { version, data }));
      }
    }
    const now = yield* today;
    if (news.length > 0 || day !== now) {
      day = now;
      looking = look();
      yield* PubSub.publish(changes, undefined);
    }
  });
  /** The services that are set up, and those of the makers whose models others offer: their prices count there. */
  const wantedBy = (inUse: ReadonlyArray<ServiceInUse>) =>
    new Set(
      inUse.flatMap(({ baseUrl, models }) => {
        const there = looking.servicesAt(baseUrl);
        return there.length > 0 ? there : models.flatMap((id) => looking.makerOf(id) ?? []);
      }),
    );

  /** What is asked for, one by one, so that what cannot be read keeps nothing else away. */
  const readAll = Effect.fnUntraced(
    function* (from: string, inUse: ReadonlyArray<ServiceInUse>) {
      const hashes = yield* readIndex(from);
      const readTheMakers = Effect.gen(function* () {
        const read = yield* readMakers(from, makers.version);
        if (read !== undefined) {
          yield* query(store.keep(MAKERS, read.version, yield* Effect.orDie(encodeMakers(read.data))));
        }
      });
      const others = [...wantedBy(inUse)].flatMap((id) => {
        const hash = hashes.get(id);
        return hash === undefined || hash === services.get(id)?.version
          ? []
          : [
              Effect.gen(function* () {
                const service = yield* readService(from, id);
                yield* query(store.keep(`${SERVICE}${id}`, hash, yield* Effect.orDie(encodeService(service))));
              }),
            ];
      });
      const [, problems] = yield* Effect.partition([readTheMakers, ...others], (one) => one);
      return problems;
    },
    Effect.provideService(HttpClient.HttpClient, http),
  );

  /** Those that were asked for once, so that one that cannot be read is not asked for all the time. */
  const tried = new Set<string>();
  const alone = yield* Semaphore.make(1);
  const refresh = Effect.gen(function* () {
    const inUse = yield* providers.services;
    if (site === null || inUse.length === 0) {
      return;
    }
    for (const id of wantedBy(inUse)) {
      tried.add(id);
    }
    // Another server on this database leaves it alone meanwhile, and it is tried again if this one stops.
    yield* query(store.begin);
    const problems: ReadonlyArray<NotRead> = yield* readAll(site, inUse).pipe(
      Effect.catchTag("NotRead", (problem) => Effect.succeed([problem])),
    );
    const [error] = problems;
    const problem = error?.message ?? null;
    if (error !== undefined) {
      yield* Effect.logWarning("models.dev was not read, and what was known stays", { error });
    }
    // Whoever is told that it was read finds it known here.
    yield* load;
    yield* query(store.end(problem));
  }).pipe(Effect.withSpan("ModelsDev.refresh"), Semaphore.withPermit(alone));

  const tick = Effect.gen(function* () {
    yield* load;
    const row = yield* query(store.refreshing);
    if (row?.isOn !== true) {
      return;
    }
    const isNew = (yield* providers.services)
      .flatMap(({ baseUrl }) => looking.servicesAt(baseUrl))
      .some((id) => !services.has(id) && !tried.has(id));
    if (row.isDue || isNew) {
      yield* refresh;
    }
  });
  // What is kept counts from the start on.
  yield* load;
  yield* throughOutages(tick).pipe(
    passingOver("What is known of models was not looked for"),
    Effect.repeat(LOOKS),
    Effect.forkScoped,
  );

  const freshness = Effect.gen(function* () {
    const row = yield* query(store.refreshing);
    const inUse = yield* providers.services;
    return {
      isOn: row?.isOn === true,
      host: site === null ? null : (URL.parse(site)?.host ?? site),
      taken: snapshot.taken,
      refreshedAt: row?.refreshedAt?.toISOString() ?? null,
      problem: row?.problem ?? null,
      services: inUse.length === 0 ? null : [...wantedBy(inUse)].toSorted(),
    };
  });

  const turn = Effect.fn("ModelsDev.turn")((isOn: boolean) => query(store.turn(isOn)));

  return ModelsDev.of({ catalog, freshness, turn, refresh });
});

export const ModelsDevLive = Layer.effect(ModelsDev, makeModelsDev()).pipe(
  Layer.provide(KnowledgeStoreLive),
  Layer.orDie,
);
