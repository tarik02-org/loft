import type { Known } from "@loft/domain/Who";

import { fromApp } from "../host/appParts.ts";

export interface MayAskForProps {
  /** What the person calls them. */
  readonly name: string;
  readonly isBot: boolean;
  /** Those of them in services, of which each is let ask by itself. */
  readonly accounts: ReadonlyArray<{ readonly who: Known; readonly label: string }>;
}

/** What somebody may ask agents for by the word of the person, with a way to say it. */
export const MayAskFor = fromApp("MayAskFor");
