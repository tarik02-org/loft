import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { ZoneId } from "@loft/domain/Zone";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";

export interface PlaceOption {
  /** `<plugin>/<what>`: settings know it by that, so it stays. */
  readonly name: string;
  /** Where it stands, with all others that say the same one. */
  readonly section: SettingsPart;
  /** What it is there, such as `Threads that rest`. */
  readonly part: SettingsPart;
  /** What one can choose, the first for where nobody says anything. */
  readonly choices: readonly [PlaceChoice, ...ReadonlyArray<PlaceChoice>];
  /** What else there is to choose in a zone, or everywhere without one: what comes and goes, such as servers. */
  readonly more?: (
    zoneId: ZoneId | undefined,
  ) => Effect.Effect<ReadonlyArray<PlaceChoice>, { readonly message: string }>;
  /** Lets one write something else. */
  readonly other?: OtherChoice;
  /** What is in the way of what was chosen, such as a server that does not allow it; empty where nothing is. */
  readonly problems?: (value: Schema.Json) => Effect.Effect<ReadonlyArray<string>, { readonly message: string }>;
}
interface OtherChoice {
  /** What a field for it is called, such as `Width and height`. */
  readonly label: string;
  readonly placeholder: string;
  /** What is kept of what somebody has written; nothing for what is none. */
  readonly read: (text: string) => Schema.Json | undefined;
  /** What is wrong with what is none. */
  readonly not: string;
  /** What one that is kept is called. */
  readonly nameOf: (value: Schema.Json) => string;
}
interface PlaceChoice {
  readonly value: Schema.Json;
  readonly name: string;
}

/**
 * What people choose of the plugin in the settings of a place, resolved from wide to narrow. The server's half gets it
 * where it is about a thread, such as `option` of `Rests`.
 */
export class PlaceOptions extends Opening<PlaceOptions, PlaceOption>()("@loft/plugin/client/PlaceOptions") {}
