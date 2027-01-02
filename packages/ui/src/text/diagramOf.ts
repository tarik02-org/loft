import { detectType, load, render } from "pele/lazy";

/** A drawing of a diagram, and how large it is by itself. */
export interface Drawn {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  /** What it is, for who does not see it. */
  readonly says: string;
}

/** So large a drawing would be slow on the page too, however fast it was made. */
const LONGEST = 1_000_000;

const SAYS: Readonly<Record<string, string>> = {
  class: "Class diagram",
  er: "Entity relationship diagram",
  flowchart: "Flowchart",
  sequence: "Sequence diagram",
  state: "State diagram",
};

/** Loads what draws diagrams of this kind. */
export const prepare = (source: string): Promise<boolean> => load(detectType(source));

interface Room {
  /** How wide it may be. What does not fit is arranged anew. */
  readonly width: number;
  readonly font?: string;
  /** Of its letters, in pixels. */
  readonly size: number;
}

/** Draws a diagram, once `prepare` has come back for it. It throws a `PeleError` for what is none. */
export function diagramOf(source: string, { width: maxWidth, font, size }: Room): Drawn {
  const { svg, width, height, type } = render(source, {
    maxWidth,
    fontSize: size,
    ...(font === undefined ? {} : { fontFamily: font }),
    links: false,
    images: false,
    outputLimit: LONGEST,
  });
  return { svg, width, height, says: SAYS[type] ?? "Diagram" };
}
