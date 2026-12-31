import { Opening } from "../Opening.ts";

export interface AddressOption {
  /** `<plugin>/<what>`: settings know it by that, so it stays. */
  readonly name: string;
  /** What it is, such as `Download from`. */
  readonly title: string;
  readonly hint?: string;
  /** What is asked while nobody says another one. */
  readonly usual: string;
}

/**
 * Addresses that the plugin's half in the server asks, where a person may want another one, such as a mirror. They are for
 * all of this Loft, and set on the plugin's page in the settings. `server/Addresses` reads them.
 */
export class Addresses extends Opening<Addresses, AddressOption>()("@loft/plugin/client/Addresses") {}
