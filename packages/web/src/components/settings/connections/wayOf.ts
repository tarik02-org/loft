import { useSearch } from "@tanstack/react-router";

import type { KnownService } from "#/components/settings/connections/KnownConnections.tsx";

/** What stands on the page of a kind of connections. */
type Way =
  /** Nothing yet: what is connected is not known. */
  | { readonly _tag: "Waiting" }
  /** What can be connected, while nothing is. */
  | { readonly _tag: "Choices" }
  /** All of a service, which is the only one there is. */
  | { readonly _tag: "Service"; readonly known: KnownService }
  /** What is connected, each row leading to its service. */
  | { readonly _tag: "Rows" };

const isLive = ({ connected, offered }: KnownService) => connected.length + offered.length > 0;

export function wayOf(known: ReadonlyArray<KnownService>, isBack: boolean): Way {
  const live = known.filter(isLive);
  const [only = known[0], ...others] = live;
  if (!known.every(({ isKnown }) => isKnown)) {
    return { _tag: "Waiting" };
  }
  const isEmpty = live.length > 0 && !live.some(({ connected }) => connected.length > 0);
  // The page of a service goes on with a sign-in that has come back to it.
  return only === undefined || (isEmpty && !(isBack && others.length === 0))
    ? { _tag: "Choices" }
    : others.length === 0
      ? { _tag: "Service", known: only }
      : { _tag: "Rows" };
}

/** Whether the browser has just come back from signing in somewhere. */
export function useIsBack(): boolean {
  const { signIn, signedIn } = useSearch({ from: "__root__" });
  return signIn !== undefined || signedIn !== undefined;
}
