import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { SuggestProps } from "./Suggested.ts";

/**
 * What `@` offers as somebody types, beside Loft's own things. What they choose becomes a mention of the plugin, whose
 * look is said by `Mentions`.
 */
export class Suggestions extends Opening<Suggestions, ComponentType<SuggestProps>>()("@loft/plugin/web/Suggestions") {}
