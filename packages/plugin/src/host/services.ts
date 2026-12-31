import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { createContext, createElement, useContext, useMemo } from "react";
import type { ReactNode } from "react";

import type { InProject } from "../client/services.ts";
import { missing } from "./missing.ts";

// What effects get from the app is the same as what components get: one `Context` of Effect, which each part of the page
// adds to. The app begins it with how it tells of things, plugins get `GoTo` and `Message`, and a project adds its `Tabs`.

const ServicesContext = createContext<Context.Context<never>>(Context.empty());

interface ServicesProps {
  /** Stays the same for as long as it says the same, or all that asks for one of them is drawn again. */
  readonly add: Context.Context<never>;
  readonly children: ReactNode;
}

/** Gives more of them to what is in it, in the place of those that had the same names. */
export function Services({ add, children }: ServicesProps) {
  const above = useContext(ServicesContext);
  const all = useMemo(() => Context.merge(above, add), [above, add]);
  return createElement(ServicesContext, { value: all }, children);
}

/** One of them, for a component. */
export function useService<Id, Service>(tag: Context.Key<Id, Service>): Service {
  return Option.getOrElse(Context.getOption(useContext(ServicesContext), tag), missing);
}

/** All that there may be. Whether an effect may ask for `Tabs` too is said where one is taken. */
type Given = InProject;

/**
 * Gives an effect what is there where the component is. The app has all of it wherever effects are taken that may ask for
 * it: one that is not there after all ends the effect with a defect that has its name.
 */
export function useGiven(): <A, E, Needs>(
  effect: Effect.Effect<A, E, Needs>,
) => Effect.Effect<A, E, Exclude<Needs, Given>> {
  const services = useContext(ServicesContext);
  // SAFETY: see above.
  return (effect) => Effect.provideContext(effect, services as Context.Context<Given>);
}
