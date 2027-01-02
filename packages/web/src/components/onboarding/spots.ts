/** Something that a tour points at, wherever it is drawn. */
export interface Spot {
  /** Of the element that is meant. */
  readonly ref: (element: HTMLElement | null) => (() => void) | undefined;
  /** The one that a person can see now: a project that is only kept has such a one too. */
  readonly find: () => HTMLElement | undefined;
}

function makeSpot(): Spot {
  const marked = new Set<HTMLElement>();
  return {
    ref: (element) => {
      if (element === null) {
        return undefined;
      }
      marked.add(element);
      return () => {
        marked.delete(element);
      };
    },
    find: () => [...marked].findLast((one) => one.checkVisibility()),
  };
}

/** All of them. `onboarding.page.test.ts` goes to each that a tour needs. */
export const SPOTS = {
  providers: makeSpot(),
  environments: makeSpot(),
  connections: makeSpot(),
  passkeys: makeSpot(),
  composer: makeSpot(),
};
