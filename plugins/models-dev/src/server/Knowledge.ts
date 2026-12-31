import { Effort, Modality, Price } from "@loft/domain/Model";
import { Protocol } from "@loft/domain/Provider";
import * as Schema from "effect/Schema";

// What is kept of models.dev, in the snapshot and in the plugin's tables alike: a tenth of what it has. What is not
// known is left out.

export const Entry = Schema.Struct({
  id: Schema.String,
  /** `<maker>/<the maker's name for it>`, where that is not `<service>/<id>`. */
  made: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  window: Schema.optionalKey(Schema.Int),
  longestInput: Schema.optionalKey(Schema.Int),
  longestAnswer: Schema.optionalKey(Schema.Int),
  efforts: Schema.optionalKey(Schema.Array(Effort)),
  takes: Schema.Array(Modality),
  makes: Schema.Array(Modality),
  /** `2026-12-08`. Only of those that make images, as nothing asks it of others. */
  released: Schema.optionalKey(Schema.String),
  price: Schema.optionalKey(Price),
  rates: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        speed: Schema.Literals(["fast", "ultrafast"]),
        price: Price,
        from: Schema.optionalKey(Schema.String),
        until: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  protocol: Schema.optionalKey(Protocol),
  /** The service does not answer for it any more, or will soon not. */
  isRetired: Schema.optionalKey(Schema.Literal(true)),
});
export type Entry = typeof Entry.Type;

/** What a service offers. */
export const Service = Schema.Struct({
  id: Schema.String,
  /** Where it speaks which protocol. */
  speaks: Schema.Array(Schema.Struct({ protocol: Protocol, baseUrl: Schema.String })),
  models: Schema.Array(Entry),
});
export type Service = typeof Service.Type;

/** Models as their makers describe them, whoever runs them. The ID is `<maker>/<name>`, and there is no price. */
export const Makers = Schema.Array(Entry);

/** Something that was read, and the hash or the ETag that it had. */
const versioned = <Of extends Schema.Top>(data: Of) => Schema.Struct({ version: Schema.String, data });

export const Snapshot = Schema.Struct({
  taken: Schema.String,
  /** Which services are at an address, also of those that are not in the snapshot. */
  addresses: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  makers: versioned(Makers),
  services: Schema.Array(versioned(Service)),
});
export type Snapshot = typeof Snapshot.Type;
