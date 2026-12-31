import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";

// What plugins know of a thing that another one shows, such as the memories that speak of a person. Neither knows the
// other: the one says what it has for a link, and the one that shows the thing draws it.

/** Something of a plugin that speaks of the thing. */
export interface ThingAbout {
  readonly id: string;
  readonly name: string;
  /** What it says, in a line. */
  readonly detail?: string;
}

export interface AboutThingsProps {
  /** How messages and notes speak of the thing: `loft:contacts/person/<id>`. It may have several, which lead to the same. */
  readonly links: ReadonlyArray<string>;
  /** Drawn at once, and again as more is known. */
  readonly children: (things: ReadonlyArray<ThingAbout>) => ReactNode;
}

/** What a plugin contributes. */
export interface AboutLook {
  /** What such things are, above several of them: `Memories`. */
  readonly title: string;
  readonly Things: ComponentType<AboutThingsProps>;
  /** Shows one of them, once a person has pressed it. */
  readonly Dialog: ComponentType<{ readonly id: string; readonly onClose: () => void }>;
}

/** What the plugin knows of a thing that another one shows, by the links to that. */
export class Abouts extends Opening<Abouts, AboutLook>()("@loft/plugin/web/Abouts") {}
