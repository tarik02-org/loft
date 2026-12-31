import { PluginId } from "@loft/domain/Plugin";
import { PLUGIN_ID } from "@loft/domain/limits";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Plugin } from "../Plugin.ts";

const isKey = Schema.is(Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}/.`))));
/** `coding/Adapters`: the plugin that gives it is known by that. It is a class, which no struct takes. */
const Tag = Schema.declare(
  (tag): tag is { readonly key: string } => Predicate.hasProperty(tag, "key") && isKey(tag.key),
);
/** What a plugin says of itself, as far as the host counts on it before it starts. */
const Said = Schema.Struct({
  id: PluginId,
  name: Schema.String,
  description: Schema.String,
  isOffAtFirst: Schema.Boolean,
  leaves: Schema.NullOr(Schema.String),
  needs: Schema.Array(Schema.Struct({ id: PluginId })),
  uses: Schema.Array(Tag),
  gives: Schema.Array(Tag),
  /** Of a half in the server. */
  tables: Schema.optionalKey(Schema.Struct({ migrations: Schema.Record(Schema.String, Schema.Unknown) })),
});

const isSaid = Schema.is(Said);

// The build may be of anything, and one that is not whole would break those beside it, too.
const isWhole = (value: { readonly layer: unknown }) => isSaid(value) && Layer.isLayer(value.layer);
export const isPlugin = (value: unknown): value is Plugin => Predicate.hasProperty(value, "layer") && isWhole(value);
