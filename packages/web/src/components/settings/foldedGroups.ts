import { usePreferenceSet } from "@loft/plugin/client/view";

/** The groups of equipment that a person has folded, by their keys: one is folded wherever it is listed. */
export const useFoldedGroups = () => usePreferenceSet("equipment/folded");
