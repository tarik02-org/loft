// When somebody did something in this app last. That it can be seen does not say that anybody looks at it: a screen stays
// on, and people go away.

/** The app is opened by somebody. */
let actedAt = Date.now();
/** The same without what only shows the app, as when a phone wakes up. */
let touchedAt = Date.now();
const heeded = new Set<() => void>();

/** Also for what they did outside of it that led here. */
export const noteActing = (): void => {
  actedAt = Date.now();
  for (const heed of heeded) {
    heed();
  }
};

export const noteTouching = (): void => {
  touchedAt = Date.now();
  noteActing();
};

export const hasActedWithin = (milliseconds: number): boolean => Date.now() - actedAt < milliseconds;
export const hasTouchedWithin = (milliseconds: number): boolean => Date.now() - touchedAt < milliseconds;

/** Calls it each time that they do, until what it answers is called. */
export function onActing(heed: () => void): () => void {
  heeded.add(heed);
  return () => {
    heeded.delete(heed);
  };
}
