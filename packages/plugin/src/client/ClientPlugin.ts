import { makerFor } from "../Plugin.ts";
import type { Self } from "../Self.ts";
import type { Addresses } from "./Addresses.ts";
import type { Calls } from "./Calls.ts";
import type { CardFacts } from "./CardFacts.ts";
import type { ModelLimits } from "./ModelLimits.ts";
import type { ModelTasks } from "./ModelTasks.ts";
import type { OtherHalf } from "./OtherHalf.ts";
import type { PlaceOptions } from "./PlaceOptions.ts";

/** What whoever draws Loft has for plugins, on a page or not. */
export type ClientServices = Addresses | Calls | CardFacts | ModelLimits | ModelTasks | OtherHalf | PlaceOptions | Self;

/** The part of the half in the app that draws nothing. `drawn` of `web/WebPlugin.ts` adds the looks. */
export const make = makerFor<ClientServices>();
