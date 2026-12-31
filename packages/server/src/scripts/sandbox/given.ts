// The parts beside this give a script what QuickJS and its extensions lack of what models take for granted. None of them
// is called here: the text of each is run in the sandbox, before anything else is there. So a part can use nothing from
// outside of itself but what it is given.

/** What each part is given. */
export interface Given {
  /** Reads the clock that the sandbox has by then. */
  readonly now: () => number;
  /** As a template would have it, and an object as JSON. */
  readonly asText: (value: unknown) => string;
  /** Makes these global, as those that are there from the start. */
  readonly install: (things: Readonly<Record<string, unknown>>) => void;
}

/** Makes that, in the sandbox too. */
export const makeGiven = (): Given => ({
  now: () => Date.now(),
  asText: (value) =>
    // SAFETY: a template takes whatever is left, as the platform does here; only the type wants a number.
    typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : `${value as number}`,
  install: (things) => {
    for (const [name, value] of Object.entries(things)) {
      Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    }
  },
});
