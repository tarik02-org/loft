import type { Sign } from "@loft/domain/Mention";
import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { SuggestProps } from "./Suggested.ts";

export interface SuggestionsFor {
  /** What somebody types for it. `#` is a sign only while a plugin offers for it. */
  readonly sign: Extract<Sign, "@" | "#">;
  /**
   * What may stand right before `#` and belongs to it, as in `acme/app#12`: it is asked with that as `before`, and the
   * mention replaces it too. Behind all else `#` is no sign.
   */
  readonly before?: RegExp;
  readonly Suggest: ComponentType<SuggestProps>;
}

/**
 * What a sign offers as somebody types, beside Loft's own things. What they choose becomes a mention of the plugin, whose
 * look is said by `Mentions`.
 */
export class Suggestions extends Opening<Suggestions, SuggestionsFor>()("@loft/plugin/web/Suggestions") {}
