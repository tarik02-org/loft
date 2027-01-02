import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ClusterApi } from "./api/ClusterApi.ts";
import type { KindOf } from "./api/discovery.ts";
import { maybe } from "./api/maybe.ts";
import type { KubeObject } from "./object.ts";

/** A cluster keeps them for an hour, which may be many: so many pages are looked through for the newest. */
const MOST_PAGES = 6;

const Event = Schema.Struct({
  type: maybe(Schema.String),
  reason: maybe(Schema.String),
  message: maybe(Schema.String),
  count: maybe(Schema.Finite),
  lastTimestamp: maybe(Schema.String),
  eventTime: maybe(Schema.String),
  series: maybe(Schema.Struct({ count: maybe(Schema.Finite), lastObservedTime: maybe(Schema.String) })),
  involvedObject: Schema.Struct({
    kind: maybe(Schema.String),
    name: maybe(Schema.String),
    namespace: maybe(Schema.String),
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
  api: Pick<ClusterApi, "listAll">,
  { kind, namespace, about, isTrouble = false }: EventsWanted,
) {
  const fields = [
    ...(about === undefined ? [] : [`involvedObject.kind=${about.kind}`, `involvedObject.name=${about.name}`]),
    ...(isTrouble ? ["type!=Normal"] : []),
  ];
  const some = { kind, namespace, fields: fields.length === 0 ? undefined : fields.join(",") };
  const { objects, isCut } = yield* api.listAll(some, MOST_PAGES);
  return { events: objects.flatMap(happeningOf).toSorted((one, other) => (one.at < other.at ? 1 : -1)), isCut };
});
