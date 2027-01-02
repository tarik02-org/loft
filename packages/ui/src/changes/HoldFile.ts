import { createContext } from "react";

/**
 * Makes a change after which files have other heights. What somebody looks at stays where it is: the file of this path,
 * or else the first in sight.
 */
export const HoldFile = createContext<(change: () => void, path?: string) => void>((change) => {
  change();
});
