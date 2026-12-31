import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";
import type { Rest } from "./Rests.ts";

/** A thread to which a person comes back after its provider has forgotten the conversation. */
export type Return = Pick<Rest, "thread" | "size" | "price" | "option">;

/**
 * Answers whether the conversation is to be summed up before the next message of the person, which they can decide
 * otherwise for that message.
 */
export class Returns extends Opening<Returns, (back: Return) => Effect.Effect<boolean>>()(
  "@loft/plugin/server/Returns",
) {}
