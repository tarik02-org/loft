import type { PluginId } from "@loft/domain/Plugin";
import type { Open } from "../Opening.ts";
import { PlaceOptions } from "../client/PlaceOptions.ts";
import type { PlaceOption } from "../client/PlaceOptions.ts";
import { Connections } from "../web/Connections.ts";
import { Looks } from "../web/Looks.ts";
import type { Look } from "../web/Looks.ts";
import type * as Context from "effect/Context";

/** Something that a plugin has added, by the key of the opening that it is for. */
export interface Contributed {
  readonly plugin: PluginId;
  readonly opening: string;
  readonly thing: unknown;
}

type OpeningOf<Id, Thing> = Context.Key<Id, Open<Thing>>;
const addedBefore = (contributed: ReadonlyArray<Contributed>, index: number): number =>
  contributed.slice(0, index).filter(({ plugin }) => plugin === contributed[index]?.plugin).length;

export const contributedTo = <Id, Thing>(
  { key }: OpeningOf<Id, Thing>,
  plugin: PluginId,
  thing: Thing,
): Contributed => ({ plugin, opening: key, thing });

/**
 * What plugins have added to an opening. The keys are for lists: a plugin may add several things. They go by what the
 * same plugin has added, so that nothing of it is drawn anew when another one comes or goes.
 */
export const addedTo = <Id, Thing>(contributed: ReadonlyArray<Contributed>, { key: opening }: OpeningOf<Id, Thing>) =>
  contributed.flatMap((one, index) =>
    one.opening === opening
      ? // SAFETY: whatever is under the key of an opening was given to that by `contributedTo`.
        [{ plugin: one.plugin, key: `${one.plugin} ${addedBefore(contributed, index)}`, thing: one.thing as Thing }]
      : [],
  );

/** All that one can choose of plugins in a place: by itself, or of what they connect. */
export const placeOptionsIn = (contributed: ReadonlyArray<Contributed>): ReadonlyArray<PlaceOption> => [
  ...addedTo(contributed, PlaceOptions).map(({ thing }) => thing),
  ...addedTo(contributed, Connections).flatMap(({ thing: { choices = [] } }) => choices),
];

/** The same of one with several places. */
export const addedAt = <Id, Thing extends { readonly at: string }, At extends Thing["at"]>(
  contributed: ReadonlyArray<Contributed>,
  opening: OpeningOf<Id, Thing>,
  at: At,
) => {
  const isThere = (thing: Thing): thing is Extract<Thing, { readonly at: At }> => thing.at === at;
  return addedTo(contributed, opening).flatMap(({ thing, ...by }) => (isThere(thing) ? [{ ...by, thing }] : []));
};

/** The same of what looks are of. */
export const lookedOf = <Of extends Look["of"]>(contributed: ReadonlyArray<Contributed>, of: Of) => {
  const isOfThat = (look: Look): look is Extract<Look, { readonly of: Of }> => look.of === of;
  return addedTo(contributed, Looks).flatMap(({ thing, ...by }) => (isOfThat(thing) ? [{ ...by, thing }] : []));
};
