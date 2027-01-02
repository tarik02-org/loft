import { oncePerMoment } from "@loft/database/Moment";
import { makeFitting, rows } from "@loft/database/Store";
import { CredentialRef } from "@loft/domain/Credential";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import * as Provider from "@loft/domain/Provider";
import { TurnLimits } from "@loft/domain/TurnSlot";
import { Zones } from "@loft/domain/Zones";
import { together } from "@loft/database/together";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ProviderStore, StoredModel, StoredProvider } from "./ProviderStore.ts";
import type { ListedModel, ListedProvider } from "./ProviderStore.ts";

const asProviders = rows(StoredProvider);
const asModels = rows(StoredModel);
const Texts = Schema.Array(Schema.NullOr(Schema.String));
/** What the database itself sees to, however broken a row is. */
const AnyProvider = Schema.Struct({
  ...StoredProvider.fields,
  name: Provider.GivenProviderName,
  protocol: Schema.NullOr(Schema.String),
  credential: Schema.NullOr(Schema.String),
  headerNames: Texts,
  models: Texts,
});
const asAnyProviders = rows(AnyProvider);
const asAnyModels = rows(Schema.Struct({ ...StoredModel.fields, id: Schema.String, own: Schema.Unknown }));
const protocolIn = Schema.decodeUnknownOption(Provider.AgentProtocol);
const credentialIn = Schema.decodeUnknownOption(CredentialRef);
const withoutBroken = (one: typeof AnyProvider.Type): ListedProvider => ({
  ...one,
  protocol: Option.getOrNull(protocolIn(one.protocol)),
  credential: Option.getOrNull(credentialIn(one.credential)),
  headerNames: one.headerNames.filter(Predicate.isNotNull),
  models: one.models.filter(Predicate.isNotNull),
  isBroken: true,
});
const Marked = Schema.Struct({ id: Schema.String, mark: Provider.ProviderMark });
const asMarks = rows(Marked);
const asLimits = rows(Schema.Struct({ id: Schema.String, limits: TurnLimits }));
const encodeLimits = Schema.encodeEffect(Schema.fromJsonString(TurnLimits));
const asZones = rows(Schema.Struct({ id: Schema.String, zones: Zones }));
const ZONED = { table: "provider_places", id: "provider", named: "provider_zones", whose: "provider" };
const encodeMark = Schema.encodeEffect(Schema.fromJsonString(Provider.ProviderMark));
const encodeOwn = Schema.encodeEffect(Schema.fromJsonString(Provider.OwnModel));

export const makeProviderStore = Effect.fn("makeProviderStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const fitting = yield* makeFitting();
  const fittingProviders = fitting("providers", StoredProvider, "name");
  const fittingModels = fitting("provider_models", Schema.Struct({ ...StoredModel.fields, id: Schema.String }));

  const providers = sql`
    SELECT name, base_url AS "baseUrl", protocol, credential, coalesce(credential = own_key, false) AS "ownsKey",
      headers, header_names AS "headerNames", offers_all AS "offersAll", models
    FROM providers ORDER BY name
  `;
  const ofModels = sql`
    SELECT provider || '/' || model AS id, provider, model, own, is_typed AS "isTyped"
    FROM provider_models ORDER BY model
  `;

  const fittingMarks = fitting("provider_marks", Marked);
  const marked = sql`SELECT provider AS id, mark FROM provider_marks`;

  const listed = Effect.gen(function* () {
    const found = yield* asAnyProviders(providers);
    const whole = new Map((yield* fittingProviders(Effect.succeed(found))).map((one) => [one.name, one]));
    return found.map((one) => {
      const fits = whole.get(one.name);
      return fits === undefined ? withoutBroken(one) : Object.assign({ isBroken: false }, fits);
    });
  });
  const listedModels = Effect.gen(function* () {
    const found = yield* asAnyModels(together(sql, ofModels));
    const whole = new Map((yield* fittingModels(Effect.succeed(found))).map((one) => [one.id, one.own]));
    return found.map(({ id, provider, model, isTyped }): ListedModel => {
      const own = whole.get(id);
      return { provider, model, isTyped, own: own ?? {}, isBroken: own === undefined };
    });
  });

  const allInStore = Effect.all({
    providers: asProviders(providers),
    models: asModels(ofModels),
    marks: asMarks(marked),
  });
  // Each turn asks for it for its model, and for what makes images.
  const list = oncePerMoment(() => Effect.all({ providers: listed, models: listedModels }, { concurrency: 2 }))(
    undefined,
  );

  // The whole table, as a row that is not there yet cannot be locked. It is small, and seldom written.
  const locked = Effect.andThen(sql`LOCK TABLE providers IN SHARE ROW EXCLUSIVE MODE`, listed);

  const save = Effect.fn("ProviderStore.save")(function* (provider: StoredProvider) {
    const { name, baseUrl, protocol, credential, ownsKey, headers, headerNames, offersAll, models } = provider;
    yield* sql`
      INSERT INTO providers (name, base_url, protocol, credential, own_key, headers, header_names, offers_all, models)
      VALUES (
        ${name}, ${baseUrl}, ${protocol}, ${credential}, ${ownsKey ? credential : null}, ${headers}, ${headerNames},
        ${offersAll}, ${models}
      )
      ON CONFLICT (name) DO UPDATE SET base_url = excluded.base_url, protocol = excluded.protocol,
        credential = excluded.credential, own_key = excluded.own_key, headers = excluded.headers,
        header_names = excluded.header_names, offers_all = excluded.offers_all, models = excluded.models
    `;
  });

  const setListed = Effect.fn("ProviderStore.setListed")(function* (
    { name, baseUrl }: Pick<StoredProvider, "name" | "baseUrl">,
    models: ReadonlyArray<string>,
  ) {
    yield* sql`UPDATE providers SET models = ${models} WHERE name = ${name} AND base_url = ${baseUrl}`;
  });

  const remove: ProviderStore["Service"]["remove"] = Effect.fn("ProviderStore.remove")(function* (name) {
    yield* sql`DELETE FROM providers WHERE name = ${name}`;
    yield* sql`DELETE FROM provider_models WHERE provider = ${name}`;
    yield* sql`DELETE FROM provider_marks WHERE provider = ${name}`;
    yield* sql`DELETE FROM provider_places WHERE provider = ${name}`;
    yield* sql`DELETE FROM provider_limits WHERE provider = ${name}`;
    yield* sql`DELETE FROM turned_off WHERE page = ${PROVIDERS} AND row = ${name}`;
  }, sql.withTransaction);

  const sayOfModels: ProviderStore["Service"]["sayOfModels"] = Effect.fn("ProviderStore.sayOfModels")(function* (
    name,
    models,
  ) {
    for (const { id, own } of models) {
      const json = yield* Effect.orDie(encodeOwn(own));
      yield* sql`
        INSERT INTO provider_models (provider, model, own) VALUES (${name}, ${id}, ${json}::text::jsonb)
        ON CONFLICT (provider, model) DO UPDATE SET own = excluded.own
      `;
    }
    yield* sql`DELETE FROM provider_models WHERE provider = ${name} AND own = '{}' AND NOT is_typed`;
  }, sql.withTransaction);

  const typeModel: ProviderStore["Service"]["typeModel"] = Effect.fn("ProviderStore.typeModel")(function* (name, id) {
    yield* sql`
      INSERT INTO provider_models (provider, model, is_typed) VALUES (${name}, ${id}, true)
      ON CONFLICT (provider, model) DO UPDATE SET is_typed = true
    `;
  });

  const marks = Effect.map(fittingMarks(marked), (all) => new Map(all.map(({ id, mark }) => [id, mark])));

  const setMark: ProviderStore["Service"]["setMark"] = Effect.fn("ProviderStore.setMark")(function* (name, mark) {
    if (mark === null) {
      yield* sql`DELETE FROM provider_marks WHERE provider = ${name}`;
      return;
    }
    const json = yield* Effect.orDie(encodeMark(mark));
    yield* sql`
      INSERT INTO provider_marks (provider, mark) VALUES (${name}, ${json}::text::jsonb)
      ON CONFLICT (provider) DO UPDATE SET mark = excluded.mark
    `;
  });

  // Each turn asks for it, together with what is turned off.
  const zonesInStore = oncePerMoment(() =>
    Effect.map(
      asZones(
        together(
          sql,
          sql`SELECT p.provider AS id, ${zonesOf(sql, ZONED, "p")} AS zones FROM provider_places p ORDER BY 1`,
        ),
      ),
      (all) => new Map(all.map(({ id, zones }) => [id, zones])),
    ),
  )(undefined);

  const setZonesInStore = Effect.fn("ProviderStore.setZones")(function* (name: string, zones: Zones) {
    yield* sql`INSERT INTO provider_places (provider) VALUES (${name}) ON CONFLICT DO NOTHING`;
    yield* Effect.provideService(setZones(ZONED, name, zones), SqlClient.SqlClient, sql);
  }, sql.withTransaction);

  const turnLimits = Effect.map(
    asLimits(sql`SELECT provider AS id, limits FROM provider_limits`),
    (all) => new Map(all.map(({ id, limits }) => [id, limits])),
  );

  const setTurnLimits = Effect.fn("ProviderStore.setTurnLimits")(function* (name: string, limits: TurnLimits) {
    if (limits.all === undefined && Object.keys(limits.models).length === 0) {
      yield* sql`DELETE FROM provider_limits WHERE provider = ${name}`;
      return;
    }
    const json = yield* Effect.orDie(encodeLimits(limits));
    yield* sql`
      INSERT INTO provider_limits (provider, limits) VALUES (${name}, ${json}::text::jsonb)
      ON CONFLICT (provider) DO UPDATE SET limits = excluded.limits
    `;
  });

  const forgetTyped: ProviderStore["Service"]["forgetTyped"] = Effect.fn("ProviderStore.forgetTyped")(
    function* (name, id) {
      yield* sql`DELETE FROM provider_models WHERE provider = ${name} AND model = ${id} AND is_typed`;
    },
  );

  return ProviderStore.of({
    all: allInStore,
    list,
    listProviders: listed,
    locked,
    save,
    setListed,
    remove,
    sayOfModels,
    typeModel,
    marks,
    setMark,
    zones: zonesInStore,
    setZones: setZonesInStore,
    turnLimits,
    setTurnLimits,
    forgetTyped,
  });
});

export const ProviderStoreLive = Layer.effect(ProviderStore, makeProviderStore());
