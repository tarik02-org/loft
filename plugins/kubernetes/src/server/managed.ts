import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { chainOf, makeReading } from "./chain.ts";
import type { Above } from "./chain.ts";
import type { Reached } from "./Clusters.ts";
import { isChart } from "./flux.ts";
import { nameOf, refOfObject } from "./object.ts";
import type { KubeObject, Named } from "./object.ts";

// What somebody hears who wants to change something that Flux applies.

/** `HelmRelease shop/web` */
const called = ({ kind: { kind }, namespace, name }: Named): string =>
  `${kind} ${namespace === undefined ? "" : `${namespace}/`}${name}`;

export interface Managed {
  /** For the person, on the card. */
  readonly doubt: string;
  /** For the agent, in place of doing it. */
  readonly instead: string;
}

/** Where one changes it instead: the nearest source that is no chart. */
const placeIn = (above: ReadonlyArray<Above>): string => {
  const [place] = above.flatMap(({ source, link }) => {
    const { path, url } = link.source ?? {};
    return source === undefined || isChart(source)
      ? []
      : [` It comes from ${path === undefined ? "" : `${path} of `}${url ?? called(source)}.`];
  });
  return place ?? "";
};

/** What of Flux applies it, and where that is from; nothing where nobody undoes a change. */
export const managerOf = Effect.fn("managerOf")(function* (
  reached: Reached,
  object: KubeObject,
): Effect.fn.Return<Managed | undefined> {
  const above = yield* chainOf(makeReading(reached), object, yield* Clock.currentTimeMillis);
  const manager = above.find(({ source }) => source !== undefined);
  if (manager === undefined) {
    return undefined;
  }
  const name = nameOf(refOfObject(object));
  const doubt = `${called(manager.named)} applies ${name} with Flux, which will undo this.${placeIn(above)}`;
  return {
    doubt,
    instead: `${doubt} Change it there instead. Nothing was done. If the person wants it changed in the cluster all the same, call it again with \`despiteFlux\`.`,
  };
});
