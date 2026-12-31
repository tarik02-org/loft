import { SaveViewValue, ViewValue } from "@loft/domain/View";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Device } from "#/connection/place.ts";

const Values = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ ...ViewValue.fields, known: SaveViewValue.fields.known })),
);
const decode = Schema.decodeUnknownOption(Values);
const encode = Schema.encodeSync(Values);

/**
 * What pages leave on this device for the next one, by the name of the kind of it: such as a message that was written
 * while the server was away.
 */
export const keptViews = (name: string, device: () => Device, page: () => string) => {
  const prefix = `loft/${name}/`;
  /** Several pages may be without the server at once, and none may write over what another has. */
  const startOf = (owner: string | null) => `${prefix}${owner ?? ""}/`;
  const all = (start: string) =>
    device()
      .keys()
      .filter((key) => key.startsWith(start));
  return {
    keep: (owner: string | null, values: ReadonlyArray<SaveViewValue>): void => {
      const key = `${startOf(owner)}${page()}`;
      if (values.length === 0) {
        device().remove(key);
        return;
      }
      try {
        device().set(key, encode(values));
      } catch {
        // There is no room: it lives as long as the page, as before.
      }
    },
    /** Gives out what there is, once: it is for who asks to save it. */
    take: (owner: string | null): ReadonlyArray<SaveViewValue> =>
      all(startOf(owner)).flatMap((key) => {
        const values = Option.getOrElse(decode(device().get(key)), () => []);
        device().remove(key);
        return values;
      }),
    clear: (): void => {
      for (const key of all(prefix)) {
        device().remove(key);
      }
    },
  };
};
