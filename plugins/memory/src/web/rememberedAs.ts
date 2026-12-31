import type { Speaker } from "@loft/domain/Speaker";
import { shortened } from "@loft/plugin/kit/Quotation";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Slug from "@loft/utils/Slug";

import { LONGEST_BODY, LONGEST_DESCRIPTION } from "../Memory.ts";
import type { Memory } from "../Memory.ts";

/** How many words of a text name it. */
const NAMING_WORDS = 5;

/** What a memory of these words is at first: called by its beginning, and all of it as its text. */
export const rememberedAs = (words: string, who: Speaker): Pick<Memory, "name" | "description" | "body" | "type"> => ({
  name: Slug.of(words.trim().split(/\s+/).slice(0, NAMING_WORDS).join(" ")),
  description: shortened(words, LONGEST_DESCRIPTION),
  body: Excerpt.clip(words.trim(), LONGEST_BODY),
  type: who === "person" ? "feedback" : "project",
});
