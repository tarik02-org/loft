import type { StartedSignIn } from "@loft/domain/Connection";
import type { OpenSignIn, SignInKind } from "@loft/domain/wayBack";
import * as Effect from "effect/Effect";
import { createStore } from "zustand";

import { here } from "#/connection/place.ts";

/** One that no form is open for: the app has a dialog for it then. */
export const openSignIn = createStore<{ readonly now: OpenSignIn | undefined }>(() => ({ now: undefined }));
export const closeSignIn = (): void => {
  openSignIn.setState({ now: undefined });
};

/**
 * Begins a sign-in, and goes to its page, unless nobody wants that any more by then. It answers with the page if the app
 * stays beside it. The app is left for it only where that leads back by itself, and this is over then only if the person
 * comes back to the app as it was.
 */
export const goToSignIn = Effect.fnUntraced(function* <E>(
  kind: SignInKind,
  start: (from: { readonly fromShell?: true }) => Effect.Effect<StartedSignIn, E>,
  isWanted: () => boolean,
): Effect.fn.Return<OpenSignIn | undefined, E> {
  const { signInAt, signsInBeside } = yield* here;
  const { page, leadsBack } = yield* start(signsInBeside ? { fromShell: true } : {});
  if (!isWanted()) {
    return undefined;
  }
  if (leadsBack) {
    yield* signInAt(page);
  }
  return signsInBeside || !leadsBack ? { kind, page, leadsBack } : undefined;
});

const heeding = new Set<(address: string) => void>();
/** Hears where a page beside the app has led back to, until what it answers is called. */
export const onSignInBack = (heed: (address: string) => void) => {
  heeding.add(heed);
  return () => {
    heeding.delete(heed);
  };
};
/** Tells who waits for it. Answers whether anybody does. */
export function comeBackTo(address: string): boolean {
  for (const heed of heeding) {
    heed(address);
  }
  return heeding.size > 0;
}
