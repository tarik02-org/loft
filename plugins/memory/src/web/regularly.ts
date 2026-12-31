import { Regularly } from "@loft/plugin-automation/contract/Regularly";
import { givenBy, useGiven } from "@loft/plugin/client/given";
import type { Given } from "@loft/plugin/client/given";
import { makePluginContext } from "@loft/plugin/client/shared";

/** What automations give, if they are on. */
export const makeRegularly = givenBy(Regularly);
const { within, useShared } = makePluginContext<{ readonly given: Given<Regularly["Service"]> }>();
export const withRegularly = (given: Given<Regularly["Service"]>) => within({ given });
/** Has something done again and again; nothing while automations are off. */
export const useRegularly = () => useGiven(useShared().given);
