import type * as Settings from "@loft/domain/Settings";

/** What the settings of a place say in words, for the search. */
export const saidIn = ({ instructions = "" }: Settings.Settings): ReadonlyArray<string> => [instructions];
