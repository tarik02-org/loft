import { isGoneNow } from "@loft/client/queries/broughtThreads";
import { knownNow } from "@loft/client/queries/together";
import type { RouterHistory } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { createStore, useStore } from "zustand";

import type { Shown } from "#/dock/front.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** What was in front in each part of the screen, where the page is one of tabs. */
    readonly front?: ReadonlyArray<Shown>;
  }
}

// Back and forward in a wide window, with the arrows as with what the browser has for it: there is one history, and that
// is the browser's. `docs/internals/interface.md` says what is a step in it.

/** Where the router has the number of an entry, among those of the browser. */
const NUMBER = "__TSR_index";
export const numberOf = (state: unknown): number =>
  Predicate.hasProperty(state, NUMBER) && typeof state[NUMBER] === "number" ? state[NUMBER] : 0;

interface Reach {
  readonly at: number;
  /** The first and the last entry that there is somewhere to go to. */
  readonly first: number;
  readonly last: number;
}
const reach = createStore<Reach>(() => ({ at: 0, first: 0, last: 0 }));

/** The browser does not say how far forward it can go. It keeps this as long as the history of the window. */
const LAST = "loft/last-step";
const decodeLast = Schema.decodeUnknownOption(Schema.FiniteFromString);

/** Which way somebody has just gone through the history; nothing once they have gone on from there. */
let way: -1 | 1 | undefined;
export const cameByHistory = (): boolean => way !== undefined;

/** Follows where the window is, until what it answers is called. */
export function followSteps(history: RouterHistory): () => void {
  const at = numberOf(history.location.state);
  const known = Option.getOrElse(decodeLast(window.sessionStorage.getItem(LAST)), () => at);
  reach.setState({ at, first: 0, last: Math.max(at, known) });
  return history.subscribe(({ location, action: { type } }) => {
    const now = numberOf(location.state);
    if (type === "PUSH") {
      way = undefined;
      reach.setState({ at: now, last: now });
      window.sessionStorage.setItem(LAST, `${now}`);
    } else if (type !== "REPLACE") {
      way = now < reach.getState().at ? -1 : 1;
      reach.setState({ at: now });
    }
  });
}

type Place = Pick<RouterHistory["location"], "pathname" | "search" | "state">;

/** Asks the tabs that are open whether going there would show anything else; nothing where that is not of them. */
type Asked = (place: Place) => boolean | undefined;
let tabs: Asked | undefined;
export function askTabs(ask: Asked): () => void {
  tabs = ask;
  return () => {
    if (tabs === ask) {
      tabs = undefined;
    }
  };
}

const partAfter = (name: string, pathname: string) => new RegExp(`^/${name}/([^/]+)`).exec(pathname)?.[1];

/** Whether there is nothing any more at an address. */
function isGone({ pathname }: Place): boolean {
  const { projects } = knownNow();
  const [thread, project] = [partAfter("threads", pathname), partAfter("projects", pathname)];
  return (
    projects.length > 0 &&
    ((thread !== undefined && isGoneNow(thread)) ||
      (project !== undefined && !projects.some(({ id }) => id === project)))
  );
}

const isWorthIt = (from: Place, to: Place): boolean =>
  !isGone(to) && (to.search !== from.search || (tabs?.(to) ?? to.pathname !== from.pathname));

/**
 * How many steps to go on from an entry that the browser has come to, as there is nothing to see: further the same way,
 * or back to where somebody was if nothing else is there. Nothing where they can stay.
 */
export function stepsOn(from: Place, to: Place): number | undefined {
  const [here, there] = [numberOf(from.state), numberOf(to.state)];
  if (here === there || isWorthIt(from, to)) {
    return undefined;
  }
  const { first, last } = reach.getState();
  const step = there < here ? -1 : 1;
  if (there + step >= first && there + step <= last) {
    return step;
  }
  reach.setState(step === -1 ? { first: here } : { last: here });
  return here - there;
}

/** Goes on the way that somebody has come, as what they came to cannot be shown. */
export function goOn(): void {
  const { at, first, last } = reach.getState();
  if (way !== undefined && at + way >= first && at + way <= last) {
    window.history.go(way);
  }
}

/** Steps one entry back or forward if the window has somewhere to go; answers whether it did. */
export function stepHistory(direction: -1 | 1): boolean {
  const { at, first, last } = reach.getState();
  if (direction === -1) {
    if (at <= first) {
      return false;
    }
    window.history.back();
    return true;
  }
  if (at >= last) {
    return false;
  }
  window.history.forward();
  return true;
}

/** The ways there are to go; the browser goes them. */
export function useSteps() {
  const canGoBack = useStore(reach, ({ at, first }) => at > first);
  const canGoForward = useStore(reach, ({ at, last }) => at < last);
  return {
    back: canGoBack
      ? () => {
          window.history.back();
        }
      : undefined,
    forward: canGoForward
      ? () => {
          window.history.forward();
        }
      : undefined,
  };
}
