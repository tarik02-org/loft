import type { ReactNode } from "react";

import { fromApp } from "../host/appParts.ts";
import type { ThingAbout } from "../web/About.ts";

export interface AboutProps {
  readonly links: ReadonlyArray<string>;
  /** Draws what one plugin has. It is asked for each of them, also with nothing. */
  readonly children: (about: {
    readonly title: string;
    readonly things: ReadonlyArray<ThingAbout>;
    readonly onOpen: (id: string) => void;
  }) => ReactNode;
}

/** What other plugins know of a thing, by the links to it. */
export const About = fromApp("About");
