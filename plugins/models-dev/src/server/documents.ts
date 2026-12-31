import { Effort, makesImages, Modality } from "@loft/domain/Model";
import type { Price } from "@loft/domain/Model";
import type { Protocol } from "@loft/domain/Provider";
import { mostUsed } from "@loft/domain/modelNames";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Entry, Service } from "./Knowledge.ts";

// What models.dev answers, and what is taken of it. Its second API is called experimental, but it alone has a document
// for each service: https://github.com/anomalyco/models.dev/blob/dev/packages/core/src/schema-v2.ts. So as little as
// possible is relied on, and a document that is not so any more is refused as a whole.

export const Index = Schema.Struct({
  providers: Schema.Record(Schema.String, Schema.Struct({ hash: Schema.NonEmptyString })),
});

const Cached = Schema.Struct({
  read: Schema.optionalKey(Schema.Finite),
  /** By how long it is kept, where there is a choice. */
  write: Schema.optionalKey(Schema.Union([Schema.Finite, Schema.Record(Schema.String, Schema.Finite)])),
});
const Cost = Schema.Struct({
  unit: Schema.optionalKey(Schema.String),
  price: Schema.Finite,
  cache: Schema.optionalKey(Schema.Struct({ ...Cached.fields, explicit: Schema.optionalKey(Cached) })),
  overrides: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        when: Schema.Record(Schema.String, Schema.Json),
        price: Schema.optionalKey(Schema.Finite),
        cache: Schema.optionalKey(Cached),
      }),
    ),
  ),
});
const Costs = Schema.Struct({
  text: Schema.optionalKey(Schema.Struct({ input: Schema.optionalKey(Cost), output: Schema.optionalKey(Cost) })),
  multipliers: Schema.optionalKey(
    Schema.Array(Schema.Struct({ when: Schema.Record(Schema.String, Schema.Json), factor: Schema.Json })),
  ),
});
type Costs = typeof Costs.Type;

const Limits = Schema.Struct({
  context: Schema.optionalKey(Schema.Finite),
  input: Schema.optionalKey(Schema.Finite),
  output: Schema.optionalKey(Schema.Finite),
});
const Modalities = Schema.Struct({ input: Schema.Array(Schema.String), output: Schema.Array(Schema.String) });

const Served = Schema.Struct({
  id: Schema.String,
  canonical_id: Schema.optionalKey(Schema.String),
  type: Schema.String,
  name: Schema.String,
  status: Schema.optionalKey(Schema.String),
  release_date: Schema.optionalKey(Schema.String),
  modalities: Modalities,
  capabilities: Schema.Struct({
    tools: Schema.Struct({ supported: Schema.Boolean }),
    reasoning: Schema.Struct({
      supported: Schema.Boolean,
      toggle: Schema.optionalKey(Schema.Boolean),
      effort: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
    }),
  }),
  limit: Schema.optionalKey(Limits),
  cost: Schema.optionalKey(Costs),
  api: Schema.Record(
    Schema.String,
    Schema.Struct({
      base_url: Schema.optionalKey(Schema.String),
      sdk: Schema.optionalKey(Schema.Struct({ aisdk: Schema.optionalKey(Schema.String) })),
    }),
  ),
});
const decodeServed = Schema.decodeUnknownOption(Served);

/** The first API still has what makers say of models, and nothing else does. */
const Made = Schema.Struct({
  id: Schema.String,
  type: Schema.optionalKey(Schema.String),
  name: Schema.String,
  tool_call: Schema.Boolean,
  reasoning: Schema.Boolean,
  release_date: Schema.optionalKey(Schema.String),
  modalities: Modalities,
  limit: Schema.optionalKey(Limits),
});
const decodeMade = Schema.decodeUnknownOption(Made);

export const ServiceDocument = Schema.Struct({
  id: Schema.String,
  models: Schema.Record(Schema.String, Schema.Unknown),
});
export const MakersDocument = Schema.Record(Schema.String, Schema.Unknown);

const PROTOCOLS: ReadonlyMap<string, Protocol> = new Map([
  ["messages", "anthropic-messages"],
  ["responses", "openai-responses"],
  ["chat-completions", "openai-completions"],
  ["generate-content", "google"],
  ["images", "openai-images"],
]);
/** It calls every service's own way to images so, and only the library to use says whose that is. */
const OF_OPENAI: ReadonlySet<string | undefined> = new Set(["@ai-sdk/openai", "@ai-sdk/openai-compatible"]);

/** No model has more, and nothing costs more: beyond that it is a slip. */
const MOST_TOKENS = 100_000_000;
const MOST_DOLLARS = 10_000;
const tokens = (count: number | undefined) =>
  count !== undefined && Number.isInteger(count) && count > 0 && count <= MOST_TOKENS ? count : undefined;
const isPaid = (amount: number) => amount >= 0 && amount <= MOST_DOLLARS;

const limitsOf = ({ context, input, output }: typeof Limits.Type = {}) => {
  const [window, longestInput, longestAnswer] = [tokens(context), tokens(input), tokens(output)];
  const fits = (count: number | undefined) => count !== undefined && (window === undefined || count <= window);
  return {
    ...(window === undefined ? {} : { window }),
    ...(longestInput !== undefined && fits(longestInput) && longestInput !== window ? { longestInput } : {}),
    ...(longestAnswer !== undefined && fits(longestAnswer) ? { longestAnswer } : {}),
  };
};

type Conditions = Readonly<Record<string, Schema.Json>>;
const TIMES: ReadonlySet<string> = new Set(["utc_hours", "utc_days", "holiday"]);
const isConditions = Schema.is(Schema.Record(Schema.String, Schema.Json));
/** Whether nothing but the time decides about it. */
const isByTime = (when: Conditions): boolean =>
  Object.entries(when).every(
    ([name, value]) =>
      TIMES.has(name) ||
      (["all", "any", "not"].includes(name) && [value].flat().every((one) => isConditions(one) && isByTime(one))),
  );

/** From how many tokens on, if only the size of the context decides. */
const sizeIn = (when: Conditions): number | undefined => {
  const { context, ...others } = when;
  if (!isConditions(context) || Object.keys(others).length > 0) {
    return undefined;
  }
  const { gt, gte } = context;
  return typeof gt === "number" ? tokens(gt) : typeof gte === "number" ? tokens(gte - 1) : undefined;
};

/** What holds from there on: that of the largest size that is reached. */
const overrideAt = ({ overrides = [] }: typeof Cost.Type, size: number) =>
  overrides
    .flatMap((override) => {
      const from = sizeIn(override.when);
      return from === undefined || from > size ? [] : [{ from, override }];
    })
    .toSorted((one, other) => other.from - one.from)[0]?.override;

/** The shortest that it is kept, as engines ask for. */
const writing = (cached: typeof Cached.Type | undefined): number | undefined => {
  const write = cached?.write;
  return typeof write === "object" ? Object.values(write).toSorted((one, other) => one - other)[0] : write;
};

/**
 * What a call costs by the size of its context. Where the hour decides too, it is the dearest one, as nobody is to be
 * told less than they pay. Regions and batches are left out. One of
 * nothing counts for none in Loft (`providers/known.ts`), and would only take room in the snapshot.
 */
const priceOf = ({ text, multipliers = [] }: Costs = {}, multiplier = 1): Price | undefined => {
  const { input, output } = text ?? {};
  if (input === undefined || output === undefined || (input.price === 0 && output.price === 0)) {
    return undefined;
  }
  const overrides = [...(input.overrides ?? []), ...(output.overrides ?? [])];
  const isPlain = [input, output].every(({ unit = "token" }) => unit === "token");
  if (!isPlain || overrides.some(({ when }) => isByTime(when))) {
    return undefined;
  }
  const factor = Math.max(
    1,
    ...multipliers.flatMap(({ when, factor: by }) => {
      const times = isConditions(by) ? by["text"] : by;
      return isByTime(when) && typeof times === "number" ? [times] : [];
    }),
  );
  const cacheRead = input.cache?.read ?? input.cache?.explicit?.read;
  const cacheWrite = writing(input.cache) ?? writing(input.cache?.explicit);
  // As services without a cache charge it.
  const base = {
    input: input.price,
    output: output.price,
    cacheRead: cacheRead ?? input.price,
    cacheWrite: cacheWrite ?? input.price,
  };
  const sizes = new Set(overrides.flatMap(({ when }) => sizeIn(when) ?? []));
  const tiers = [...sizes]
    .toSorted((one, other) => one - other)
    .map((above) => {
      const read = overrideAt(input, above);
      const paid = read?.price ?? base.input;
      return {
        above,
        input: paid,
        output: overrideAt(output, above)?.price ?? base.output,
        cacheRead: read?.cache?.read ?? (cacheRead === undefined ? paid : base.cacheRead),
        cacheWrite: writing(read?.cache) ?? (cacheWrite === undefined ? paid : base.cacheWrite),
      };
    });
  // Not 0.30000000000000004.
  const times = (amount: number) => Number((amount * factor * multiplier).toFixed(6));
  const all = [base, ...tiers].map((rates) => ({
    input: times(rates.input),
    output: times(rates.output),
    cacheRead: times(rates.cacheRead),
    cacheWrite: times(rates.cacheWrite),
  }));
  const [first, ...others] = all;
  return first === undefined || !all.every((rates) => Object.values(rates).every(isPaid))
    ? undefined
    : { ...first, tiers: tiers.flatMap(({ above }, index) => (others[index] ? [{ above, ...others[index] }] : [])) };
};

/** Those a person can choose. One that thinks by a number of tokens is left to who knows how to ask for that. */
const effortsOf = ({
  supported,
  toggle = false,
  effort,
}: (typeof Served.Type)["capabilities"]["reasoning"]): ReadonlyArray<Effort> | undefined => {
  if (!supported) {
    return ["off"];
  }
  const said = new Set(effort?.map((level) => (level === "none" ? "off" : level)));
  const levels = Effort.literals.filter((level) => said.has(level) || (level === "off" && toggle));
  return levels.some((level) => level !== "off") ? levels : undefined;
};

const isModality = Schema.is(Modality);
/** `image/png` is an image, and `application/pdf` a file. */
const modalityOf = (kind: string): Modality => {
  const [name = kind] = kind.split("/");
  return isModality(name) ? name : "file";
};
const modalitiesIn = (kinds: ReadonlyArray<string>) => {
  const said = new Set(kinds.map(modalityOf));
  return Modality.literals.filter((one) => said.has(one));
};
const aboutMedia = ({ input, output }: typeof Modalities.Type, released: string | undefined) => {
  const media = { takes: modalitiesIn(input), makes: modalitiesIn(output) };
  return makesImages(media) && released !== undefined ? { ...media, released } : media;
};
/** An agent needs one that calls tools, and answers in words. */
const isOfUse = (type: string, { output }: typeof Modalities.Type, hasTools: boolean) =>
  type === "image"
    ? makesImages({ makes: modalitiesIn(output) })
    : type === "chat" && hasTools && output.length === 1 && output[0] === "text";

/** What can be read of all; nothing if that is less than half, as the document has another form then. */
const mostOf = <Read>(
  models: Readonly<Record<string, unknown>>,
  decode: (model: unknown) => Option.Option<Read>,
): ReadonlyArray<Read> | undefined => {
  const all = Object.values(models);
  const read = all.flatMap((model) => Option.toArray(decode(model)));
  return read.length === 0 || read.length * 2 < all.length ? undefined : read;
};

/** Where it is spoken to, the usual way first. */
const spokenIn = ({ api }: typeof Served.Type) =>
  Object.entries(api).flatMap(([name, { base_url: baseUrl, sdk }]) => {
    const protocol = name === "images" && !OF_OPENAI.has(sdk?.aisdk) ? undefined : PROTOCOLS.get(name);
    return protocol === undefined || baseUrl === undefined || !/^https:\/\/[^\s{}$]+$/.test(baseUrl)
      ? []
      : [{ protocol, baseUrl: baseUrl.replace(/\/+$/, "") }];
  });

const ratesOf = (cost: Costs) =>
  (cost.multipliers ?? []).flatMap(
    ({ when: { service_tier: tier, date, ...other }, factor }): NonNullable<Entry["rates"]> => {
      if (!isConditions(tier) || Object.keys(other).length > 0) {
        return [];
      }
      const name = tier["equals"];
      const by = isConditions(factor) ? factor["text"] : factor;
      if ((name !== "priority" && name !== "ultrafast") || typeof by !== "number" || by <= 0) {
        return [];
      }
      const price = priceOf(cost, by);
      const { gte, lt } = isConditions(date) ? date : {};
      return price === undefined
        ? []
        : [
            {
              speed: name === "priority" ? "fast" : name,
              price,
              ...(typeof gte === "string" ? { from: gte } : {}),
              ...(typeof lt === "string" ? { until: lt } : {}),
            },
          ];
    },
  );

const entryOf = (model: typeof Served.Type, service: string, speaks: Service["speaks"]): Entry => {
  const { id, canonical_id: made = `${service}/${id}` } = model;
  const efforts = effortsOf(model.capabilities.reasoning);
  const media = aboutMedia(model.modalities, model.release_date);
  // An image is not paid for as words are.
  const price = makesImages(media) ? undefined : priceOf(model.cost);
  const rates = price === undefined || model.cost === undefined ? [] : ratesOf(model.cost);
  const ways = spokenIn(model);
  const first = ways.find(({ protocol }) => makesImages(media) && protocol === "openai-images") ?? ways[0];
  const isUsual = speaks.some(({ protocol, baseUrl }) => protocol === first?.protocol && baseUrl === first.baseUrl);
  return {
    id,
    ...(made === `${service}/${id}` ? {} : { made }),
    name: model.name,
    ...limitsOf(model.limit),
    ...(efforts === undefined ? {} : { efforts }),
    ...media,
    ...(price === undefined ? {} : { price }),
    ...(rates.length === 0 ? {} : { rates }),
    ...(first !== undefined && isUsual ? { protocol: first.protocol } : {}),
    ...(model.status === "deprecated" ? { isRetired: true } : {}),
  };
};

const madeEntry = ({ id, name, reasoning, modalities, limit, release_date: released }: typeof Made.Type): Entry => ({
  id,
  name,
  ...limitsOf(limit),
  // Which efforts there are is only known of those that serve it.
  ...(reasoning ? {} : { efforts: ["off"] }),
  ...aboutMedia(modalities, released),
});

/** Nothing for a document that makes no sense. */
export const serviceOf = ({ id: service, models }: typeof ServiceDocument.Type): Service | undefined => {
  const read = mostOf(models, decodeServed)?.filter(({ type, modalities, capabilities }) =>
    isOfUse(type, modalities, capabilities.tools.supported),
  );
  if (read === undefined) {
    return undefined;
  }
  const speaks = [...Map.groupBy(read.flatMap(spokenIn), ({ protocol }) => protocol).values()].flatMap(
    (all) => mostUsed(all) ?? [],
  );
  return { id: service, speaks, models: read.map((model) => entryOf(model, service, speaks)) };
};

/** Nothing for a document that makes no sense. */
export const makersOf = (document: typeof MakersDocument.Type): ReadonlyArray<Entry> | undefined =>
  mostOf(document, decodeMade)
    ?.filter(({ type = "chat", modalities, tool_call: hasTools }) => isOfUse(type, modalities, hasTools))
    .map(madeEntry);
