import { createContext, useContext, useEffect, useRef } from "react";

export interface Shown {
  /** The key of the thing below, or of the part, that somebody came to see. */
  readonly id: string | undefined;
  /** Another one each time they come, also to the same thing. */
  readonly visit: number;
}

export const ShownThing = createContext<Shown>({ id: undefined, visit: 0 });

/** What is higher than this of the window is shown from its top. */
const TALL = 0.6;

/** Brings its parent into sight and marks it for a moment, if somebody came to see it. The parent has to be `relative`. */
export function ShownMark({ id }: { readonly id: string | null }) {
  const shown = useContext(ShownThing);
  return id !== null && shown.id === id ? <Mark key={shown.visit} /> : null;
}

function Mark() {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const isTall = (mark.current?.offsetHeight ?? 0) > window.innerHeight * TALL;
    mark.current?.scrollIntoView({ block: isTall ? "start" : "center" });
    // What keeps a place would else go back to that before the browser tells of this one.
    mark.current?.closest("[data-anchored-scroll]")?.dispatchEvent(new Event("scroll"));
  }, []);
  return (
    <span
      ref={mark}
      aria-hidden
      className="settings-mark pointer-events-none absolute inset-0 z-10 scroll-my-4 rounded-[inherit]"
    />
  );
}
