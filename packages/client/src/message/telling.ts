/** How an app tells of something whose place on the page is gone, or was never in sight. */
export interface Telling {
  /** For a moment, with what there is to do about it. */
  readonly done: (says: string, action?: { readonly name: string; readonly onAct: () => void }) => void;
  /** What did not work and why, until the person puts it away: `The project was not renamed`. */
  readonly failed: (what: string, why: unknown) => void;
  /** The same for what says all itself. */
  readonly problem: (says: string) => void;
}
