import { LimitRpcs } from "./LimitRpcs.ts";
import { SpentRpcs } from "./SpentRpcs.ts";

/** All that the app asks: a plugin answers one group. */
export class UsageRpcs extends SpentRpcs.merge(LimitRpcs) {}
