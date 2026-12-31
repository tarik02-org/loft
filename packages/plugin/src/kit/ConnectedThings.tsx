import { Things } from "@loft/ui/Things";
import type { ThingsProps } from "@loft/ui/Things";
import { useContext } from "react";

import { RowsHereContext } from "../host/zoneHere.ts";

interface ConnectedThingsProps<Thing> extends Omit<ThingsProps<Thing>, "empty" | "id" | "things" | "ways"> {
  /** All that there are; nothing until they are known. `keyOf` one is the `key` that `Known` says of it. */
  readonly things: ReadonlyArray<Thing> | undefined;
  /** For a row that stands for others, such as a group: the keys of those. It is there while one of them is. */
  readonly keysOf?: (thing: Thing) => ReadonlyArray<string>;
  /** What one is called where there is none: `account`. */
  readonly one: string;
}

/** What is connected with a service, on its page. For a zone it has only what can be used there. */
export function ConnectedThings<Thing>({ things, one, keyOf, keysOf, ...props }: ConnectedThingsProps<Thing>) {
  const here = useContext(RowsHereContext);
  const all = things ?? [];
  return (
    <Things
      id={null}
      // The page has a way for all that it has.
      ways={[]}
      things={
        here === undefined
          ? all
          : all.filter((thing) => (keysOf?.(thing) ?? [keyOf(thing)]).some((key) => here.has(key)))
      }
      keyOf={keyOf}
      empty={things === undefined ? null : all.length === 0 ? `No ${one} yet.` : `No ${one} in this zone.`}
      {...props}
    />
  );
}
