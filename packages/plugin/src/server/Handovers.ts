import { Opening } from "../Opening.ts";
import type { HandoverStrategy } from "./Handover.ts";

/** Ways to hand a conversation over to another engine, which people and settings can choose. */
export class Handovers extends Opening<Handovers, HandoverStrategy>()("@loft/plugin/server/Handovers") {}
