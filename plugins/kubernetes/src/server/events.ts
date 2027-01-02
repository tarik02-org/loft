import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ClusterApi } from "./api/ClusterApi.ts";
import type { KindOf } from "./api/discovery.ts";
import type { KubeObject } from "./object.ts";

/** A cluster keeps them for an hour, which may be many: so many are looked through for the newest. */
const PAGE = 500;
const MOST_PAGES = 6;

const Time = Schema.optionalKey(Schema.NullOr(Schema.String));
const Event = Schema.Struct({
  type: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  count: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  lastTimestamp: Time,
  eventTime: Time,
  series: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ count: Schema.optionalKey(Schema.Finite), lastObservedTime: Time })),
  ),
  involvedObject: Schema.Struct({
    kind: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(Schema.String),
    namespace: Schema.optionalKey(Schema.String),
  }),
});
const eventIn = Schema.decodeUnknownOption(Event);

export const Happening = Schema.Struct({
  at: Schema.String,
  type: Schema.String,
  reason: Schema.String,
  /** `shop/Pod/web-1` */
  about: Schema.String,
  message: Schema.String,
  count: Schema.Finite,
});
export type Happening = typeof Happening.Type;

const happeningOf = (object: KubeObject): ReadonlyArray<Happening> => {
  const event = Option.getOrUndefined(eventIn(object.raw));
  if (event === undefined) {
    return [];
  }
  const { involvedObject: about, series } = event;
  const at = series?.lastObservedTime ?? event.lastTimestamp ?? event.eventTime ?? object.head.creationTimestamp;
  const time = Date.parse(at ?? "");
  return [
    {
      at: Number.isNaN(time) ? "" : Iso.of(time),
      type: event.type ?? "Normal",
      reason: event.reason ?? "",
      about: [about.namespace, about.kind, about.name].filter((part) => part !== undefined && part !== "").join("/"),
      message: event.message ?? "",
      count: series?.count ?? event.count ?? 1,
    },
  ];
};

export interface EventsWanted {
  /** The kind of events themselves. */
  readonly kind: KindOf;
  readonly namespace: string | undefined;
  readonly about?: { readonly kind: string; readonly name: string } | undefined;
  readonly isTrouble?: boolean;
}

/** What has happened lately, the newest first. */
export const eventsOf = Effect.fn("eventsOf")(function* (
  api: Pick<ClusterApi, "list">,
  { kind, namespace, about, isTrouble = false }: EventsWanted,
) {
  const fields = [
    ...(about === undefined ? [] : [`involvedObject.kind=${about.kind}`, `involvedObject.name=${about.name}`]),
    ...(isTrouble ? ["type!=Normal"] : []),
  ];
  const all: Array<Happening> = [];
  let page: string | undefined;
  for (let looked = 0; looked < MOST_PAGES; looked += 1) {
    const found = yield* api.list({
      kind,
      namespace,
      limit: PAGE,
      page,
      ...(fields.length === 0 ? {} : { fields: fields.join(",") }),
    });
    all.push(...found.objects.flatMap(happeningOf));
    page = found.page;
    if (page === undefined) {
      break;
    }
  }
  return { events: all.toSorted((one, other) => (one.at < other.at ? 1 : -1)), isCut: page !== undefined };
});
